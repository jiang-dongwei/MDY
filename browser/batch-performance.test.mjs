import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {observeReceipt,call} from './common.mjs';
import {direct,executePreview,loadPreview,loadPreviewBatch} from './bridge.mjs';
import {conflictKeys,multi} from './modules/multi.mjs';
import {previewViews} from '../mcp/job-results.mjs';
import {createRelay} from '../mcp/relay.mjs';
import {jobWaiters} from '../mcp/job-wait.mjs';
import {reservations} from './modules/write-reservations.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter,once} from 'node:events';
import {ApiAdapter} from '../extension/api.js';
import {McpGate} from '../extension/mcp-policy.js';
import {envelope,site} from '../tests/v25-helpers.js';

const clientToken='client-fixture'.repeat(4),bridgeToken='bridge-fixture'.repeat(4);
const headers={Authorization:'Bearer '+bridgeToken,'X-Xutu-Bridge-Id':'fixture-peer','X-Xutu-Bridge-Protocol':'2','X-Xutu-Extension-Version':'5.4.0'};
const identity={accountId:'a',expectedUsername:'fixture',username:'fixture',actor:'QA',verified:true};
const result=()=>({status:'success',steps:[{status:'success',serverVerified:true}]});
const fixture=(id,op='records.linkNode',params={taskId:id,planId:'summary',before:{projectId:'project',nodeSelectionNeedsReview:false}},data={permission:{decision:'direct'}})=>{
  return {id,kind:'preview',status:'completed',createdAt:Date.now(),result:{previewJobId:id,
    command:{requestId:'req-'+id,steps:[{op,params}]},result:{status:'success',steps:[{data:{...data,largeUserContent:'x'.repeat(15000)}}]}}};
};
const planFixture=id=>{
  const plan=fixture(id,'plan.batch',{}, {permission:{decision:'direct',basis:'plan.batch.owner_import',writeAttempted:false,targetId:'graph',revision:1,reviewStatus:'draft'},
    revision:1,operation:'plan.batch',before:{planOwner:'fixture-owner'},flowCheck:{canSubmit:true},
    validation:{localStructure:'passed',website:{actor:'fixture-owner',write:'not_attempted',reviewStatus:'draft'}}});
  plan.result.command.steps[0].target={id:'graph',version:1};return plan;
};

test('desktop projection preserves every scheduling and permission decision without transferring full preview content',()=>{
  const jobs=new Map([
    fixture('node'),fixture('submit','records.submit',{kind:'task',action:'update',targetId:'task',before:{projectId:'old',projectPlanId:'graph'},payload:{projectId:'new'}},{permission:{decision:'unknown'}}),
    fixture('review','records.review',{requestId:'application'},{before:{target_id:'task',kind:'task',payload:{planId:'graph',projectId:'project'}},permission:{decision:'allowed'}}),
    fixture('create','records.submit',{kind:'project',action:'create',payload:{referenceNumber:'P1234'}},{expectedStatus:'pending'}),
    fixture('stage','records.submitProjectStage',{projectId:'project'}),fixture('link','records.link',{kind:'task',targetId:'t',planId:'new',before:{planId:'old',projectId:'p'}}),
    fixture('number','records.claimNumber',{kind:'JH'})
  ].map(row=>[row.id,row]));
  const plan=planFixture('plan');jobs.set(plan.id,plan);
  assert.equal(direct(plan.result),true);
  for(const [index,change] of [p=>p.permission.revision=2,p=>p.validation.website.actor='different',p=>p.permission.reviewStatus='submitted',p=>p.flowCheck.canSubmit=false].entries()){
    const bad=planFixture('bad-'+index);change(bad.result.result.steps[0].data);jobs.set(bad.id,bad);assert.equal(direct(bad.result),false);
  }
  const views=previewViews(jobs,[...jobs.keys(),'unavailable']);
  for(const {id,status,preview} of views){
    if(status==='unavailable'){assert.equal(id,'unavailable');continue;}
    const original=jobs.get(id).result;
    assert.equal(direct(preview),direct(original));assert.deepEqual(conflictKeys(preview),conflictKeys(original));
    assert.equal(preview.command.requestId,original.command.requestId);
  }
  assert.doesNotMatch(JSON.stringify(views),/largeUserContent|fixture-owner/);assert.throws(()=>previewViews(jobs,['node','node']));
});

test('default batch saves a verified new draft once without asking for review or sending a review request',async()=>{
  const web=site(),api=new ApiAdapter(web.request);
  const gate=new McpGate((c,g)=>new ApiAdapter(web.request,{beforeSubmit:g?.verify}).run(c.steps[0],c).then(step=>({status:'success',steps:[{status:'success',...step}]})),async()=>({account:web.actor}));
  const step={id:'new',op:'plan.create',params:{number:'DRAFT-FIXTURE',title:'New draft fixture'}};
  const command=envelope([step]);
  const preview=await gate.handle({kind:'preview',id:'new',command});
  assert.equal(web.calls.filter(row=>row.method==='POST').length,0);
  assert.equal(direct(preview),true);
  for(const change of [d=>delete d.permission,d=>d.plannedTargetId='other',d=>d.flowCheck.canSubmit=false,d=>d.validation.website.write='attempted']){
    const bad=structuredClone(preview);change(bad.result.steps[0].data);
    assert.equal(direct(bad),false);
  }
  const jobs=new Map([['new',{id:'new',kind:'preview',status:'completed',result:preview}]]);
  const loadBatch=async(_cfg,ids)=>previewViews(jobs,ids);
  assert.equal(direct((await loadBatch({},['new']))[0].preview),true);
  assert.doesNotMatch(JSON.stringify(await loadBatch({},['new'])),/New draft fixture|USER_A/);
  const invoke=async(_cfg,op,args)=>{
    if(op==='xutu_execute'){
      const result=await gate.handle({kind:'execute',previewJobId:args.previewJobId,approval:args.approval});
      jobs.set(args.jobId,{status:'completed',result});return {jobId:args.jobId,status:'completed'};
    }
    assert.equal(op,'xutu_result');return jobs.get(args.jobId);
  };
  const report=await multi({items:[{accountId:'a',previewJobId:'new'}],approval:'1'},()=>({}),{
    loadBatch,execute:(cfg,p,options)=>executePreview(cfg,p,{...options,invoke})
  });
  assert.equal(report.results[0].status,'success');
  assert.equal(report.results[0].result.steps[0].websiteState.reviewStatus,'draft');
  assert.deepEqual(web.calls.filter(row=>row.method==='POST').map(row=>row.path),['/api/plans']);
  await assert.rejects(api.run(step,{...command,mode:'preview'}),{code:'PLAN_NUMBER_CONFLICT'});
  await assert.rejects(api.run({...step,params:{...step.params,owner:'OTHER'}},{...command,mode:'preview'}),{code:'PERMISSION_DENIED'});
  await assert.rejects(gate.handle({kind:'execute',previewJobId:'new',approval:'1'}),{code:'PREVIEW_EXPIRED'});
  assert.equal(web.calls.filter(row=>row.method==='POST').length,1);
});

test('default batch submits a verified owner graph through the compact desktop relay',async t=>{
  const {server,jobs}=createRelay({clientToken,bridgeToken,desktop:true});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const cfg={url:'http://127.0.0.1:'+server.address().port,clientToken};
  const plan=planFixture('owner');jobs.set(plan.id,plan);
  const next=async()=>await (await fetch(cfg.url+'/bridge/next',{headers})).json();
  assert.equal(await next(),null);
  const run=multi({items:[{accountId:'a',previewJobId:plan.id}],approval:'1'},()=>cfg,{loadBatch:loadPreviewBatch,ms:3000});
  let dispatched;
  for(let i=0;i<30&&!dispatched;i++){dispatched=await next();if(!dispatched)await pause(15);}
  assert.equal(dispatched?.kind,'execute');assert.equal(dispatched.previewJobId,plan.id);
  const reply=await fetch(cfg.url+'/bridge/result',{method:'POST',headers,body:JSON.stringify({id:dispatched.id,result:result()})});
  assert.equal(reply.status,200);
  assert.equal((await run).groups.saved.length,1);
  assert.equal(await next(),null);
});

test('account invalidation preserves an unstarted receipt without releasing dispatched work',async t=>{
  const {server,jobs,invalidate}=createRelay({clientToken,bridgeToken,desktop:true});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const dir=mkdtempSync(join(tmpdir(),'mdy-queue-invalidation-'));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
  const cfg={url:'http://127.0.0.1:'+server.address().port,clientToken};
  const ledger=reservations(dir);
  const queued={id:'not-sent',status:'queued',kind:'execute'},sent={id:'in-flight',status:'dispatched',kind:'execute'};
  jobs.set(queued.id,queued);jobs.set(sent.id,sent);
  ledger.reserve({accountId:'a',jobId:queued.id,requestId:'first',keys:['task:one']});
  ledger.reserve({accountId:'b',jobId:sent.id,requestId:'second',keys:['task:two']});
  invalidate();
  const before=await call(cfg,'xutu_result',{jobId:queued.id});
  const after=await call(cfg,'xutu_result',{jobId:sent.id});
  assert.equal(before.result.outcome,'not_executed');
  assert.equal(ledger.settle('a',before),true);
  assert.equal(ledger.settle('b',after),false);
  assert.equal(ledger.find('a',queued.id),undefined);
  assert.equal(ledger.find('b',sent.id).requestId,'second');
});

async function exercise(fast){
  const {server,jobs}=createRelay({clientToken,bridgeToken,desktop:fast});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const cfg={url:'http://127.0.0.1:'+server.address().port,clientToken};
  const counts={identity:0,receipt:0,previewLookup:0,write:0},writes=[];
  const items=Array.from({length:24},(_,i)=>({accountId:'a',previewJobId:'p'+i}));
  for(const {previewJobId:id} of items)jobs.set(id,fixture(id));
  const cancel=new AbortController();
  let idle;
  const firstIdle=new Promise(resolve=>{idle=resolve;});
  const bridge=(async()=>{
    while(!cancel.signal.aborted){
      const response=await fetch(cfg.url+'/bridge/next'+(fast?'?wait=1':''),{headers,signal:cancel.signal});
      assert.equal(response.status,200);
      const job=await response.json();
      if(!job){idle();await pause(fast?5:3000,undefined,{signal:cancel.signal});continue;}
      await pause(10,undefined,{signal:cancel.signal});
      let completed;
      if(job.kind==='status'){counts.identity++;completed=identity;}
      else{assert.equal(job.kind,'execute');writes.push(job.previewJobId);completed=result();}
      const posted=await fetch(cfg.url+'/bridge/result',{method:'POST',headers,body:JSON.stringify({id:job.id,result:completed}),signal:cancel.signal});
      assert.equal(posted.status,200);
    }
  })().catch(error=>{if(!cancel.signal.aborted)throw error;});
  if(fast){
    // A first authenticated idle request is held; prime the protocol without waiting for idle timeout.
    await pause(20);
  }else await firstIdle;
  const invoke=(cfg,name,args,ms)=>{
    if(name==='xutu_result'){if(jobs.get(args.jobId)?.kind==='preview')counts.previewLookup++;else counts.receipt++;}
    if(name==='xutu_preview_views')counts.previewLookup++;
    if(name==='xutu_execute')counts.write++;
    if(!fast&&args?.waitMs){const {waitMs,...legacy}=args;return call(cfg,name,legacy,ms);}
    return call(cfg,name,args,ms);
  };
  try{
    const start=performance.now();
    const batch=await multi({items,approval:'确认这批24个具体预览'},()=>cfg,{
      check:async(_cfg,id,deadline)=>{
        const ticket=await invoke(cfg,'xutu_status',{},Math.max(1,deadline-Date.now()));
        const receipt=await observeReceipt(cfg,ticket.jobId,deadline,invoke,fast);
        assert.equal(receipt.result?.accountId,id);assert.equal(receipt.result.verified,true);
      },
      ...(fast?{loadBatch:(c,ids,dl)=>loadPreviewBatch(c,ids,dl,invoke)}:{load:(c,id,dl)=>loadPreview(c,id,dl,invoke)}),
      execute:(c,p,o)=>executePreview(c,p,{...o,invoke,wait:fast})
    });
    const ms=Math.round(performance.now()-start);
    assert.deepEqual(writes,items.slice(0,writes.length).map(x=>x.previewJobId));
    assert.equal(new Set(writes).size,writes.length);assert.equal(counts.write,new Set([...jobs.values()].filter(row=>row.kind==='execute').map(row=>row.previewJobId)).size);
    assert.equal(batch.results.length,24);
    if(fast)assert.equal(batch.groups.saved.length,24);
    return {ms,saved:batch.groups.saved.length,...counts};
  }finally{cancel.abort();await bridge;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

test('24 same-account synthetic writes: compare desktop wakeups against the old 3s idle poll',async t=>{
  const before=await exercise(false),after=await exercise(true);
  t.diagnostic(JSON.stringify({before,after}));
  assert.ok(before.saved<24);assert.ok(after.ms<before.ms);assert.equal(before.identity,1);assert.equal(after.identity,1);
  assert.equal(before.previewLookup,24);assert.equal(after.previewLookup,1);assert.equal(after.receipt,25);
});

test('waiters free the slot on disconnect or expiry and wake only matching keys',async()=>{
  const w=jobWaiters(1),first=new EventEmitter(),second=new EventEmitter();
  let woke=false;
  const pending=w.wait('old',first,1000).then(()=>{woke=true;});
  w.wake('other');await Promise.resolve();assert.equal(woke,false);
  await w.wait('full',second,1000);assert.equal(second.listenerCount('close'),0);
  first.emit('close');await pending;assert.equal(first.listenerCount('close'),0);
  await w.wait('expiry',second,2);assert.equal(second.listenerCount('close'),0);
  const wake=w.wait('now',first,1000);w.wake('now');await wake;assert.equal(first.listenerCount('close'),0);
});

test('desktop wait remains opt-in, authenticated, version checked and single-dispatch',async()=>{
 const {server,jobs}=createRelay({clientToken,bridgeToken,desktop:true});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const cfg={url:'http://127.0.0.1:'+server.address().port,clientToken};
 const endpoint=cfg.url+'/bridge/next',legacy=()=>fetch(endpoint,{headers,signal:AbortSignal.timeout(1000)});
 try{
  assert.equal(await (await legacy()).json(),null);
  const denied=await fetch(endpoint+'?wait=1',{signal:AbortSignal.timeout(1000),headers:{...headers,Authorization:'Bearer wrong'}});assert.equal(denied.status,401);
  const incompatible=await fetch(endpoint+'?wait=1',{signal:AbortSignal.timeout(1000),headers:{...headers,'X-Xutu-Extension-Version':'0'}});assert.equal(incompatible.status,426);
  const waiting=fetch(endpoint+'?wait=1',{headers,signal:AbortSignal.timeout(1000)});
  jobs.set('preview',fixture('preview'));
  const first=await call(cfg,'xutu_execute',{approval:'1',previewJobId:'preview'});
  const duplicate=await call(cfg,'xutu_execute',{approval:'1',previewJobId:'preview'});
  assert.equal(first.jobId,duplicate.jobId);
  assert.equal((await (await waiting).json()).id,first.jobId);
  assert.equal(await (await legacy()).json(),null);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});