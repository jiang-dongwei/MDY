import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiAdapter} from '../extension/api.js';
import {domains,domainRequest,readBatchRequest} from '../browser/modules/domains.mjs';
import {direct,writeStatus} from '../browser/bridge.mjs';
import {conflictKeys} from '../browser/modules/multi.mjs';

const read='records.projectTaskTypes',write='records.setProjectTaskType',legacy='records.excludeProjectCheck';
const projectId='fixture-project',type='硬件工程',issue='missing:'+type;
function fixture(){
 const state={session:{actor:'同名测试员',username:'fixture-a'},canEdit:true,reason:'',count:0,other:'已有原因',effect:'applied',hideTodo:false},posts=[];
 const adapter=new ApiAdapter(async(url,method,body)=>{
  if(url==='/api/session')return {...state.session};
  if(url==='/api/records/project-task-types?id='+projectId)return {canEdit:state.canEdit,rows:[{type,count:state.count,reason:state.reason},{type:'软件',count:0,reason:state.other}]};
  if(url==='/api/records/project-checks/detail?id='+projectId)return {rows:state.effect==='stale'? [{key:issue}]:state.hideTodo?[]:state.reason?[{key:issue,excluded:state.reason}]:state.count?[]:[{key:issue}]};
  assert.equal(url,'/api/records/project-checks');assert.equal(method,'POST');posts.push(body);
  if(state.effect==='denied')throw Object.assign(Error('denied'),{code:'PERMISSION_DENIED'});
  state.reason=body.reason;
  if(state.effect==='removed')state.hideTodo=true;
  if(state.effect==='sibling')state.other='被更改';
  if(state.effect==='unknown')throw Object.assign(Error('unknown'),{code:'NETWORK_ERROR'});
  return state.effect==='pending'?{status:'pending'}:{ok:true};
 });
 const run=(op,params,mode)=>adapter.run({id:'s',op,params},{mode,requestId:'fixture-request'});
 return {state,posts,run,read:async()=> (await run(read,{projectId},'execute')).data,
  change:(before,mode='execute',patch={})=>run(write,{projectId,type,before,notRequired:true,reason:' 不适用 ',...patch},mode)};
}

test('MCP exposes targeted read/write without dropping original operation',()=>{
 const tool=domains.find(t=>t.name==='mdy_records');
 for(const [op,wire] of [[read,'xutu_read'],[write,'xutu_preview'],[legacy,'xutu_preview']])assert.equal(domainRequest(tool,{op}).wire,wire);
 assert.doesNotThrow(()=>readBatchRequest({items:[{op:read,params:{projectId}}]}));
 assert.throws(()=>readBatchRequest({items:[{op:write,params:{projectId}}]}));
 assert.deepEqual(conflictKeys({command:{steps:[{op:write,params:{projectId}}]}}),['project:'+projectId]);
});

test('preview is read-only; confirm and restore send one native write each and verify both fields and todo',async()=>{
 const f=fixture(),start=await f.read();
 const view=await f.change(start.before,'preview');
 assert.equal(view.data.permission.decision,'direct');assert.equal(f.posts.length,0);
 assert.ok(direct({command:{steps:[{op:write}]},result:{status:'success',steps:[view]}}));
 const saved=await f.change(start.before);
 assert.equal(saved.serverVerified,true);assert.equal(saved.data.after.notRequired,true);assert.equal(saved.data.todo.excluded,'不适用');
 assert.deepEqual(f.posts,[{projectId,issue,action:'exclude',reason:'不适用'}]);
 const current=await f.read();assert.equal(current.rows.find(r=>r.type==='软件').reason,'已有原因');
 const noChange=await f.change(current.before);assert.equal(f.posts.length,1);
 assert.equal(writeStatus({status:'success',steps:[{status:'success',...noChange}]}),'no_change');
 const restored=await f.change(current.before,'execute',{notRequired:false,reason:''});
 assert.equal(restored.data.after.notRequired,false);assert.equal(restored.data.todo.excluded,'');
 assert.deepEqual(f.posts.at(-1),{projectId,issue,action:'restore',reason:''});
});

test('before dispatch rejects scope, concurrent changes, established tasks, stale identity and invalid reason',async()=>{
 for(const scenario of ['scope','permission','concurrent','count','identity','reason']){
  const f=fixture();if(scenario==='count')f.state.count=1;
  const {before}=await f.read();let patch={};
  if(scenario==='scope')before.projectId='other';
  if(scenario==='permission')f.state.canEdit=false;
  if(scenario==='concurrent')f.state.other='同期修改';
  if(scenario==='identity')f.state.session.username='same-display-different-person';
  if(scenario==='reason')patch={reason:'  '};
  await assert.rejects(f.change(before,'execute',patch),e=>e.outcome==='not_executed',scenario);
  assert.equal(f.posts.length,0);
 }
});

test('never reports pending, divergent, or ambiguous writes as success, and does not repost',async()=>{
 for(const effect of ['stale','sibling','pending','unknown','denied']){
  const f=fixture(),{before}=await f.read();f.state.effect=effect;
  await assert.rejects(f.change(before),e=>{
   if(effect==='unknown')assert.equal(e.diagnostic.automaticRetry,false);
   return e.outcome===(effect==='denied'?'not_executed':'unconfirmed');
  },effect);
  assert.equal(f.posts.length,1);
 }
});

test('a disappeared excluded todo counts as removed, but restoration needs positive evidence when the type is still missing',async()=>{
 const f=fixture(),{before}=await f.read();
 f.state.effect='removed';
 assert.equal((await f.change(before)).data.todoStatus,'absent');
 const excluded=await f.read();
 await assert.rejects(f.change(excluded.before,'execute',{notRequired:false,reason:''}),e=>
  e.outcome==='unconfirmed'&&e.diagnostic.settingVerified&&!e.diagnostic.todoVerified&&!e.diagnostic.todoVisible);
 assert.equal(f.posts.length,2);
 assert.ok(before.todos[issue]);
});

test('legacy quality exclusion still uses its original request and receipt contract',async()=>{
 const before={projectId,step:'quality',issue,canHandle:true},posts=[];
 const adapter=new ApiAdapter(async(url,method,body)=>{
  if(url==='/api/session')return {actor:'fixture-a',username:'fixture-a'};
  if(url==='/api/records/project-todos')return {rows:[posts.length?{...before,excluded:'legacy reason'}:before]};
  assert.equal(url,'/api/records/project-checks');assert.equal(method,'POST');posts.push(body);return {};
 });
 const step={id:'legacy',op:legacy,params:{projectId,issue,before,reason:'legacy reason'}};
 await adapter.run(step,{mode:'preview'});assert.deepEqual(posts,[]);
 assert.equal((await adapter.run(step,{mode:'execute'})).serverVerified,true);
 assert.deepEqual(posts,[{projectId,issue,reason:'legacy reason'}]);
});