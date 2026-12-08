import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesRecord} from '../extension/records.js';
import {ApiAdapter} from '../extension/api.js';
import {McpGate} from '../extension/mcp-policy.js';
import {multi} from '../browser/modules/multi.mjs';
import {direct,executePreview,writeStatus} from '../browser/bridge.mjs';
import {domainRequest,domains} from '../browser/modules/domains.mjs';
import {integrated,site,envelope} from './v25-helpers.js';

function fixture(){
 const web=site(), requests=[], tasks=[], projects=[{id:'P',kind:'internal',referenceNumber:'JH-QA',shortName:'QA',owner:'USER_A',planId:''}],meta={reviewer:false,types:['硬件'],statuses:['等待','已完成'],users:['USER_A']};
 const base=web.request,posts=[];
 let alter=false, reject=false, applyTaskUpdate=false;
 web.request=async(path,method='GET',body)=>{
  if(path==='/api/number-claims/options?kind=JH')return {items:[{number:'JH-QA'}]};
  if(path==='/api/records/meta')return structuredClone(meta);
  if(path==='/api/records/projects')return structuredClone(projects);
  if(path==='/api/records/requests'&&method==='GET')return structuredClone(requests);
  if(path==='/api/records/tasks')return structuredClone(tasks);
  if(path.startsWith('/api/records/')&&method==='POST'){
   posts.push(structuredClone(body));
   if(reject)throw Object.assign(Error('denied'),{code:'PERMISSION_DENIED'});
   if(path==='/api/records/link'){projects[0].planId=body.planId;return {};}
   if(path.endsWith('/review')){requests[0].status=body.decision==='reject'?'rejected':'approved';requests[0].payload=structuredClone(body.payload);return requests[0];}
   const row={...structuredClone(body),id:'R'+requests.length,status:body.direct?'approved':'pending'};
   requests.push(row);
   if(alter)row.payload.shortName='Unexpected';
   if(applyTaskUpdate&&body.kind==='task'&&body.action==='update'&&body.direct)
    Object.assign(tasks.find(task=>task.id===body.targetId),body.payload);
   return {id:row.id,status:row.status};
  }
  return base(path,method,body);
 };
 const system=integrated(web),gate=new McpGate(c=>system.executor.run(c),async()=>web.actor);
 const command=(op,params)=>envelope([{id:'r',op,params}]);
 return {web,gate,system,meta,requests,tasks,projects,posts,command,api:new ApiAdapter(web.request),set alter(v){alter=v;},set reject(v){reject=v;},set applyTaskUpdate(v){applyTaskUpdate=v;}};
}
const payload={projectGroupName:'测试项目群',kind:'internal',referenceNumber:'JH-QA',shortName:'QA',owner:'USER_A'};
test('explicit reviewer uses its own scope, preview and confirmation without falling back to the default account',async()=>{
 for(const scenario of ['allowed','outside_scope','identity_changed','site_denied']){
  const a=fixture(),b=fixture(),review=b;
  const row={id:'R',kind:'project',action:'create',status:'pending',payload,canReview:true};
  review.requests.push(row);review.meta.reviewer=true;
  const request=domainRequest(domains.find(t=>t.name==='mdy_records'),{accountId:'b',op:'records.review',params:{requestId:'R',before:structuredClone(row),decision:'approve',payload}});
  assert.equal(request.wire,'xutu_preview');
  const preview=await review.gate.handle({kind:'preview',id:'p',command:request.args.command});
  assert.equal(preview.result.status,'success');assert.equal(b.posts.length,0);
  if(scenario==='identity_changed')b.web.actor='OTHER';
  if(scenario==='site_denied'){row.canReview=false;b.meta.reviewer=false;}
  const routes=[];
  const resolve=id=>{
   routes.push(id);
   if(scenario==='outside_scope'&&id==='b')throw Error('scope');
   return id==='b'?b:a;
  };
  const args={items:[{accountId:'b',previewJobId:'p'}],approval:'1',allowReview:true};
  const run=()=>multi(args,resolve,{load:async cfg=>{assert.equal(cfg,b);return preview;},execute:async(cfg,_p,options)=>{
   assert.equal(cfg,b);assert.equal(options.approval,'1');
   try{const result=await cfg.gate.handle({kind:'execute',previewJobId:'p',approval:options.approval});return {status:result.status};}
   catch(error){return {status:'not_executed',reason:error.code};}
  }});
  if(scenario==='outside_scope')await assert.rejects(run(),/scope/);
  else{const result=await run();assert.equal(result.groups.saved.length,scenario==='allowed'?1:0);}
  assert.ok(routes.length&&routes.every(id=>id==='b'));
  assert.equal(a.posts.length,0);assert.equal(b.posts.length,scenario==='allowed'?1:0);
 }
});

test('MCP new project remains pending, reads back and request replay does not write twice',async()=>{
 const f=fixture(),c=f.command('records.submit',{kind:'project',action:'create',payload});
 const preview=await f.gate.handle({kind:'preview',id:'preview',command:c});
 assert.equal(preview.result.steps[0].data.expectedStatus,'pending');assert.equal(f.posts.length,0);
 const result=await f.gate.handle({kind:'execute',previewJobId:'preview',approval:'提交隔离申请'});
 assert.equal(result.status,'success');assert.equal(result.steps[0].data.status,'pending');assert(result.steps[0].serverVerified);
 const again=await f.system.executor.run({...c,mode:'execute'});
 assert.equal(again.status,'success');assert.equal(f.posts.length,1);
});
test('review permission, update basis and readback mismatch are enforced',async()=>{
 for(const op of ['records.review','records.link']){
  const f=fixture(),p=op==='records.review'?{requestId:'R',before:{},decision:'approve',payload}:{kind:'project',targetId:'P',before:f.projects[0],planId:''};
  await assert.rejects(f.api.run({id:'r',op,params:p},{mode:'preview'}),{code:'PERMISSION_DENIED'});
 }
 const f=fixture();await assert.rejects(f.api.run({id:'r',op:'records.submit',params:{kind:'project',action:'update',targetId:'P',before:{},payload}},{mode:'execute'}),{code:'VERSION_CONFLICT'});assert.equal(f.posts.length,0);
 f.alter=true;await assert.rejects(f.api.run({id:'r',op:'records.submit',params:{kind:'project',action:'create',payload}},{mode:'execute'}),{code:'SERVER_NOT_CONFIRMED',outcome:'unconfirmed'});
});
test('reviewers still submit new records for approval and can review and link',async()=>{
 const f=fixture();f.meta.reviewer=true;f.meta.canAssociate=true;
 await assert.rejects(f.api.run({id:'r',op:'records.submit',params:{kind:'project',action:'create',direct:true,payload}},{mode:'preview'}),{code:'INVALID_SCHEMA'});
 await f.api.run({id:'r',op:'records.submit',params:{kind:'project',action:'create',payload}},{mode:'execute'});
 const before=structuredClone(f.requests[0]);
 const r=await f.api.run({id:'review',op:'records.review',params:{requestId:before.id,before,decision:'approve',payload}},{mode:'execute'});
 assert.equal(r.data.status,'approved');assert(r.serverVerified);
 const link=await f.api.run({id:'link',op:'records.link',params:{kind:'project',targetId:'P',before:f.projects[0],planId:''}},{mode:'execute'});
 assert(link.serverVerified);
});

test('task boardName survives MCP submission, partial update and approval',async()=>{
 const f=fixture(),payload={projectId:'P',type:'硬件',subject:'QA_BOARD',boardName:'CO0000 Synthetic Board',owner:'USER_A'};
 const c=f.command('records.submit',{kind:'task',action:'create',payload});
 const preview=await f.gate.handle({kind:'preview',id:'board',command:c});
 assert.equal(preview.result.status,'success');assert.equal(f.posts.length,0);
 const result=await f.gate.handle({kind:'execute',previewJobId:'board',approval:'提交隔离板卡任务'});
 assert.equal(result.status,'success');assert.equal(result.steps[0].data.record.payload.boardName,payload.boardName);assert(result.steps[0].serverVerified);
 f.tasks.push({id:'T',...payload,status:'等待'});
 const update=f.command('records.submit',{kind:'task',action:'update',targetId:'T',before:structuredClone(f.tasks[0]),payload:{projectId:'P',type:'硬件',subject:'QA_UPDATED',owner:'USER_A'}});
 const saved=await f.system.executor.run({...update,mode:'execute'});
 assert.equal(saved.status,'success');assert.equal(f.posts.at(-1).payload.boardName,payload.boardName);
 f.meta.reviewer=true;
 const before=structuredClone(f.requests.at(-1));
 const reviewed=await f.api.run({id:'review',op:'records.review',params:{requestId:before.id,before,decision:'approve',payload:{projectId:'P',type:'硬件',subject:'QA_UPDATED',owner:'USER_A'}}},{mode:'preview'});
 assert.equal(reviewed.data.after.payload.boardName,payload.boardName);
});

test('a date-only edit preserves the exact stored title in preview, submission and receipt',async()=>{
 const f=fixture();
 const original={id:'T',projectId:'P',type:'硬件',subject:'QA_BOARD',owner:'USER_A',title:'硬件_QA_BOARD',targetDate:'2026-12-11'};
 f.tasks.push(original);
 const step={id:'date',op:'records.submit',params:{kind:'task',action:'update',targetId:'T',before:structuredClone(original),
   payload:{projectId:'P',type:original.type,subject:original.subject,owner:original.owner,targetDate:'2026-12-12'}}};
 const preview=await f.api.run(step,{mode:'preview'});
 assert.equal(preview.data.after.payload.title,original.title);
 assert.equal(f.posts.length,0);
 assert.equal(matchesRecord({...preview.data.after.payload,title:'硬件-QA_BOARD'},preview.data.after.payload,true,original),false);
 const result=await f.api.run(step,{mode:'execute'});
 assert.equal(f.posts[0].payload.title,original.title);
 assert.equal(result.data.record.payload.title,original.title);
 assert.equal(result.data.record.payload.targetDate,'2026-12-12');
 step.params.payload.subject='NEW_NAME';
 const renamed=await f.api.run(step,{mode:'preview'});
 assert.equal(renamed.data.after.payload.title,'硬件_NEW_NAME');
});

function cancelFixture(reviewer,restore=false){
 const f=fixture();f.meta.reviewer=reviewer;f.meta.statuses.push('待验收','已取消');
 const before={id:'T',projectId:'P',owner:'USER_A',type:'硬件',subject:'QUAL',title:'硬件-QUAL',status:restore?'已取消':'待验收',
  targetDate:'2026-12-12',completedAt:'',boardName:'Board',boardSource:'customer',wxNumber:'WX1',note:'Keep'};
 f.tasks.push(structuredClone(before));
 const command=f.command('records.submit',{kind:'task',action:'update',targetId:before.id,before,payload:{status:restore?'待验收':'已取消'},direct:reviewer});
 const preview=()=>f.gate.handle({kind:'preview',id:'cancel',command});
 const run=()=>f.gate.handle({kind:'execute',previewJobId:'cancel',approval:'1'});
 return {...f,command,preview,run,enableReadback:()=>{f.applyTaskUpdate=true;}};
}

test('restoration uses the original preview, distinguishes direct and review, and refuses a competing request',async()=>{
 for(const reviewer of [true,false]){
  const f=cancelFixture(reviewer,true);f.enableReadback();const preview=await f.preview();
  assert.equal(preview.result.status,'success');assert.equal(direct(preview),reviewer);assert.equal(f.posts.length,0);
  assert.equal(writeStatus(await f.run()),reviewer?'success':'pending');assert.equal(f.posts.length,1);
  assert.equal(f.tasks[0].status,reviewer?'待验收':'已取消');
 }
 const f=cancelFixture(true,true);await f.preview();f.requests.push({id:'other',kind:'task',status:'pending',action:'nodes',target_id:'T'});
 assert.equal(writeStatus(await f.run()),'not_executed');assert.equal(f.posts.length,0);
});

test('waiting-acceptance cancellation uses the reviewer record edit and verifies the actual task',async()=>{
 const f=cancelFixture(true);f.enableReadback();
 const preview=await f.preview();assert.equal(direct(preview),true);assert.equal(f.posts.length,0);
 const expected={...f.tasks[0],status:'已取消'};delete expected.id;
 assert.deepEqual(preview.result.steps[0].data.after,{kind:'task',action:'update',targetId:'T',payload:expected,direct:true});
 const outcome=await f.run();
 assert.equal(writeStatus(outcome),'success');assert.equal(f.posts.length,1);
 assert.equal(outcome.steps[0].data.task.status,'已取消');
 await assert.rejects(f.run(),{code:'PREVIEW_EXPIRED'});assert.equal(f.posts.length,1);
});

test('ordinary cancellation is previewed as an application and never runs without explicit review opt-in',async()=>{
 const f=cancelFixture(false),preview=await f.preview();
 assert.equal(direct(preview),false);assert.equal(preview.result.steps[0].data.permission.decision,'review');
 const skipped=await executePreview({},preview,{approval:'1',invoke:async()=>assert.fail('must not dispatch')});
 assert.equal(skipped.status,'skipped');assert.match(skipped.reason,/allowReview:true/);
 const outcome=await f.run();
 assert.equal(writeStatus(outcome),'pending');assert.equal(f.posts.length,1);assert.equal(f.posts[0].direct,false);
 assert.equal(f.tasks[0].status,'待验收');
});

test('cancellation rechecks identity, exact task state and reviewer permission; uncertain readback does not become success',async()=>{
 for(const change of ['actor','permission','state','readback']){
  const f=cancelFixture(true);assert.equal(direct(await f.preview()),true);
  if(change==='actor'){
   f.web.actor='USER_B';await assert.rejects(f.run(),{code:'TARGET_CHANGED'});assert.equal(f.posts.length,0);continue;
  }
  if(change==='permission')f.meta.reviewer=false;
  if(change==='state')f.tasks[0].status='已完成';
  const outcome=await f.run();
  assert.equal(writeStatus(outcome),change==='readback'?'unconfirmed':'not_executed');
  assert.equal(f.posts.length,change==='readback'?1:0);
 }
});
