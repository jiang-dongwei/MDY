import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiAdapter} from '../extension/api.js';
import {Executor,fail} from '../extension/core.js';
import {HistoryManager,isBusinessWrite} from '../extension/history.js';
import {McpGate} from '../extension/mcp-policy.js';
import {envelope,memory,rename,site} from './v25-helpers.js';

function fixture(){
 let now=0,posts=0,expire=false;
 const task={id:'T',projectId:'P',canSelectNodes:true,nodeSelectionNeedsReview:false,owner:'owner',projectNodeLinks:[]};
 const request=async(path,method)=>{
  if(method==='POST'){posts++;throw Error('unexpected write');}
  if(path.endsWith('/session'))return {actor:'owner',username:'verified',role:'user'};
  if(path.endsWith('/meta'))return {canAssociate:true,reviewer:false};
  if(path.endsWith('/tasks'))return [task];
  if(path.endsWith('/nodes')){if(expire)now=300001;return {planId:'PLAN',nodes:[{id:'1'}]};}
  if(path.endsWith('/requests'))return [{id:'R',status:'pending',canReview:false}];
  if(path.endsWith('/project-todos'))return {rows:[{projectId:'P',step:'tasks',canSubmit:true},{projectId:'P',step:'plan',canSubmit:true,qualityBlocked:true}]};
  if(path.endsWith('/work-tasks'))return [{planId:'PLAN',from:'1',to:'2',canAssign:true,canComplete:false}];
  throw Error(path);
 };
 const store=memory(),jobs=memory(),history=new HistoryManager(store,request,{lookupRequest:id=>jobs.get('job:'+id)});
 const executor=new Executor(jobs,(s,e,c)=>new ApiAdapter(request,{beforeSubmit:c?.guard?.verify}).run(s,e),{
  context:async(_e,guard)=>({guard}),
  before:async(e,ctx)=>({...ctx,prepared:e.mode==='execute'&&e.steps.some(isBusinessWrite)?await history.prepare('owner',e):null}),
  after:async(e,r,c)=>history.finish('owner',c?.prepared,e,r)
 });
 const gate=new McpGate((e,guard)=>executor.run(e,guard),async()=>({account:'owner'}),()=>now);
 const command=envelope([{id:'link',op:'records.linkNode',params:{taskId:'T',planId:'PLAN',nodeId:'1',before:{...task}}}]);
 return {command,gate,task,request,history,store,jobs,posts:()=>posts,expire(){expire=true;},next(){expire=false;now=300002;}};
}

test('expiry at the final node-link guard keeps a not-executed receipt and clears the history marker',async()=>{
 const f=fixture();const p=await f.gate.handle({id:'p',kind:'preview',command:f.command});
 assert.equal(p.result.steps[0].data.permission.decision,'direct');f.expire();
 const result=await f.gate.handle({kind:'execute',previewJobId:'p',approval:'确认预览'});
 assert.equal(result.steps[0].code,'PREVIEW_EXPIRED');assert.equal(result.steps[0].outcome,'not_executed');
 assert.equal(result.historySummary.unconfirmed,false);assert.equal(f.posts(),0);
 assert.equal((await f.history.state('owner')).pending,null);
 assert.deepEqual((await f.jobs.get('job:'+f.command.requestId)).result.steps,result.steps);
 f.next();const fresh={...f.command,requestId:'fresh',mode:'execute'};
 assert.ok(await f.history.prepare('owner',fresh));
});

test('legacy expiry reconciliation requires the exact local receipt and preserves it',async()=>{
 const f=fixture(),command={...f.command,mode:'execute'};
 const prepared=await f.history.prepare('owner',command),key='job:'+command.requestId;
 const steps=[{id:'link',status:'failed',code:'PREVIEW_EXPIRED',outcome:'unconfirmed',serverVerified:false}];
 const base={requestId:command.requestId,status:'failed',steps,historySummary:{unconfirmed:true}};
 await f.history.finish('owner',prepared,command,base);
 await f.jobs.set(key,{signature:'fixture-signature',result:{...base,requestId:'another'}});
 assert.equal((await f.history.diagnosePending('owner')).canResolve,false);
 await f.jobs.set(key,{signature:'fixture-signature',result:{...base,steps:[{...steps[0],code:'SERVER_NOT_CONFIRMED'}]}});
 assert.equal((await f.history.diagnosePending('owner')).canResolve,false);
 await f.jobs.set(key,{signature:'fixture-signature',result:base});
 const report=await f.history.diagnosePending('owner');
 assert.equal(report.reconciliation,'not_dispatched');assert.equal(report.canResolve,true);
 await assert.rejects(f.history.resolvePending('owner',{reviewToken:'different'}),{code:'HISTORY_REVIEW_REQUIRED'});
 await f.history.resolvePending('owner',{reviewToken:report.reviewToken});
 assert.equal((await f.history.state('owner')).pending,null);assert.deepEqual((await f.jobs.get(key)).result,base);
 assert.equal(f.posts(),0);
});

test('an unresolved history entry for one plan blocks another plan of the same account',async()=>{
 const f=site(),history=new HistoryManager(memory(),f.request),actor=f.actor;
 f.add('first');f.add('other');
 const first=envelope([rename('first','First edit',1)],{mode:'execute'});
 const other=envelope([rename('other','Other edit',1)],{mode:'execute'});
 const prepared=await history.prepare(actor,first);
 await history.finish(actor,prepared,first,{steps:[{id:'editfirst',status:'failed',outcome:'unconfirmed'}]});
 const pending=(await history.list(actor)).pending;
 assert.equal(pending.requestId,first.requestId);
 f.calls.length=0;
 await assert.rejects(history.prepare(actor,other),{code:'HISTORY_SNAPSHOT_INCOMPLETE',outcome:'not_executed'});
 assert.deepEqual(f.calls,[]);
 assert.deepEqual((await history.list(actor)).pending,pending);
});

test('website permissions are scoped to the exact action and site flags; no role inference or writes',async()=>{
 const f=fixture(),api=new ApiAdapter(f.request);
 const invoke=async(action,id,more={})=>(await api.run({id:'check',op:'site.permissions',params:{action,id,...more}},{mode:'execute'})).data;
 const node=()=>invoke('records.linkNode','T');
 assert.deepEqual((await node()).target,{kind:'task',id:'T',projectId:'P'});
 assert.equal((await node()).username,'verified');assert.equal((await node()).decision,'direct');
 f.task.nodeSelectionNeedsReview=true;assert.equal((await node()).decision,'review');
 delete f.task.nodeSelectionNeedsReview;assert.equal((await node()).decision,'unknown');
 f.task.canSelectNodes=false;assert.equal((await node()).decision,'denied');
 assert.equal((await invoke('records.submit','T',{kind:'task'})).decision,'unknown');
 assert.equal((await invoke('records.submit','T',{kind:'task',submission:'direct'})).decision,'denied');
 assert.equal((await invoke('records.review','R')).decision,'denied');
 assert.equal((await invoke('records.submitProjectStage','P',{stage:'tasks'})).decision,'direct');
 assert.equal((await invoke('records.submitProjectStage','P',{stage:'plan'})).decision,'denied');
 assert.equal((await invoke('records.submitProjectStage','P')).decision,'unknown');
 assert.equal((await invoke('task.assign','PLAN',{fromNodeId:'1',toNodeId:'2'})).decision,'direct');
 assert.equal((await invoke('task.updateStatus','PLAN',{fromNodeId:'1',toNodeId:'2'})).decision,'denied');
 assert.equal((await invoke('task.assign','PLAN',{fromNodeId:'1',toNodeId:'3'})).decision,'unknown');
 assert.equal(f.posts(),0);
 const wrong=new ApiAdapter(async()=>fail('NOT_LOGGED_IN'));
 await assert.rejects(wrong.run({op:'site.permissions',params:{action:'records.linkNode',id:'T'}},{mode:'execute'}),{code:'NOT_LOGGED_IN'});
});