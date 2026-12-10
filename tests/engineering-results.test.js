import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiAdapter} from '../extension/api.js';
import {writeStatus} from '../browser/bridge.mjs';
import {readOps} from '../extension/mcp-policy.js';

const projectId='qa-project',taskId='qa-task',number='FG-QA-07',version='V2.1';
const selection={projectId,taskId,number,version};
const url='https://alidocs.dingtalk.com/i/nodes/offline-qa';
const select={number,version,status:'published',resultName:'Synthetic Result'};
const previous={number:'FG-QA-01',version:'V1',status:'published',resultName:'Previous Synthetic Result',url:url+'-old',libraryComplete:false};
const linkedPath='/api/records/tasks/qa-task/engineering-results',reviewPath='/api/records/tasks/qa-task/completion';
const refusal=code=>Object.assign(Error('fixture refusal'),{code});

function site({kind='FG',route}={}){
 const session={actor:'Synth Operator',username:'synthetic',role:'user'};
 const task={id:taskId,projectId,number:'TASK-QA',type:kind==='HD'?'硬件工程':'FPGA工程',status:'待验收',completedAt:'',targetDate:'2026-12-19',
  projectPlanId:'qa-plan',projectNodeId:'n1',projectNodeLinks:[{id:'n1',isKey:true}]};
 const state={results:{kind,canEdit:true,linked:[{...previous,libraryComplete:kind==='HD'}],items:[select],occupied:[]},
  registry:{page:1,total:1,items:[select]},review:null,canSubmit:true,reviewEvidence:true,session,task};
 const posts=[];
 const request=async(path,method,body)=>{
  const replacement=await route?.(path,method,body,state,posts);
  if(replacement!==undefined)return replacement;
  if(path==='/api/session')return structuredClone(state.session);
  if(path==='/api/records/tasks')return [structuredClone(task)];
  if(path.startsWith('/api/engineering-numbers?')&&!method)return structuredClone(state.registry);
  if((path===linkedPath||path===linkedPath+'?q='+number)&&!method)return structuredClone(state.results);
  if(path===linkedPath&&method==='POST'){
   posts.push({path,body});
   state.results.linked=body.results.map(r=>({...state.results.linked.find(old=>old.number===r.number)??select,...r}));
   return {linked:structuredClone(state.results.linked)};
  }
  assert.equal(path,reviewPath);
  if(method==='POST'){
   posts.push({path,body});
   state.review={state:'pending',cycle:1,completion_date:body.completedAt,evidence:state.reviewEvidence?state.results.linked:[]};
   return {ok:true};
  }
  return structuredClone({enabled:true,task,review:state.review,canSubmit:state.canSubmit,approver:false,engineering:state.results.linked,events:[]});
 };
 const adapter=new ApiAdapter(request);
 const run=(op,params,mode='execute')=>adapter.run({id:'sample',op,params},{mode,requestId:'qa-synthetic'});
 const query=p=>run('records.engineeringResults',{...selection,...p}).then(r=>r.data);
 const prepare=async()=>({...selection,url,...(kind==='HD'?{libraryComplete:true}:{}),before:(await query()).before,
  completionBefore:(await run('records.taskCompletion',{taskId})).data,completedAt:'2026-12-08',note:'Synthetic proof checked'});
 return {run,query,prepare,posts,state};
}

test('scoped read and single confirmation retain prior links and submit the verified engineering evidence',async()=>{
 const s=site(),p=await s.prepare(),op='records.completeWithEngineering';
 assert.equal(readOps.has('records.engineeringResults'),true);assert.equal(readOps.has(op),false);
 const preview=await s.run(op,p,'preview');
 assert.equal(preview.data.permission.decision,'review');assert.equal(preview.data.atomic,false);assert.equal(s.posts.length,0);
 const result=await s.run(op,p);
 assert.equal(result.serverVerified,true);assert.equal(writeStatus({status:'success',steps:[{status:'success',...result}]}),'pending');
 assert.deepEqual(s.posts,[{path:linkedPath,body:{results:[{number:previous.number,url:previous.url,libraryComplete:false},{number,url,libraryComplete:false}]}},
  {path:reviewPath,body:{action:'submit',note:p.note,completedAt:p.completedAt,evidence:[]}}]);
 assert.equal(s.state.task.projectNodeId,'n1');assert.equal(s.state.task.completedAt,'');
 await assert.rejects(s.run(op,p),e=>e.outcome==='not_executed');assert.equal(s.posts.length,2);
});

test('lookup separates visible missing, published but ineligible, unverified version, occupancy and permissions',async()=>{
 const s=site();assert.equal((await s.query()).state,'ready');
 assert.equal((await s.query({version:'V9'})).state,'version_mismatch');
 s.state.results.items=[];assert.equal((await s.query()).state,'not_eligible');
 s.state.registry={page:1,total:0,items:[]};assert.equal((await s.query()).state,'missing_artifact');
 s.state.registry={page:1,total:1,items:[{...select,status:'reserved'}]};assert.equal((await s.query()).state,'not_published');
 s.state.results.occupied=[{...select,taskNumber:'OTHER-QA'}];
 assert.equal((await s.query()).occupiedByTaskNumber,'OTHER-QA');
 s.state.results.occupied=[];s.state.results.canEdit=false;assert.equal((await s.query()).state,'permission_denied');
 s.state.results.canEdit=true;s.state.results.items=[{...select,version:undefined}];assert.equal((await s.query()).state,'version_unavailable');
 s.state.registry={page:1,total:1,items:[select]};assert.equal((await s.query()).state,'ready');
 s.state.results.items=[select,{...select}];assert.equal((await s.query()).state,'ambiguous');
 assert.equal(s.posts.length,0);
});

test('wrong project, stale basis, expired result and HD affirmation never dispatch',async()=>{
 const s=site({kind:'HD'}),p=await s.prepare(),op='records.completeWithEngineering';
 await assert.rejects(s.run(op,{...p,projectId:'other-project'}),e=>e.code==='TARGET_CHANGED');
 await assert.rejects(s.run(op,{...p,libraryComplete:false}),e=>e.code==='INVALID_SCHEMA');
 await assert.rejects(s.run(op,{...p,url:'https://dingtalk.com.example.invalid/x'}),e=>e.code==='INVALID_SCHEMA');
 s.state.results.linked[0].url+='changed';await assert.rejects(s.run(op,p),e=>e.code==='VERSION_CONFLICT'&&e.outcome==='not_executed');
 assert.equal(s.posts.length,0);
 const unavailable=site({route(path){if(path.startsWith(linkedPath))throw refusal('TARGET_NOT_FOUND');}});
 assert.equal((await unavailable.query()).state,'contract_or_target_unavailable');
});

test('ambiguous writes, first-stage partial and wrong completion evidence retain original protection',async()=>{
 const op='records.completeWithEngineering';
 const scenarios=[
  {route(path,method){if(path===linkedPath&&method==='POST')throw refusal('NETWORK_ERROR');}, association:'unknown',completion:'not_sent',count:0},
  {route(path,method,_body,state,posts){if(path===reviewPath&&!method&&posts.length)state.canSubmit=false;},association:'saved',completion:'not_sent',count:1},
  {route(path,method,_body,state){if(path===reviewPath&&method==='POST')state.reviewEvidence=false;},association:'saved',completion:'unknown',count:2}
 ];
 for(const {route,association,completion,count} of scenarios){
  const s=site({route}),p=await s.prepare();await s.run(op,p,'preview');
  await assert.rejects(s.run(op,p),e=>e.outcome==='unconfirmed'&&e.diagnostic.association===association&&e.diagnostic.completion===completion&&!e.diagnostic.automaticRetry);
  assert.equal(s.posts.length,count);
 }
});

test('an already linked exact result needs no association write; changing original proof is forbidden',async()=>{
 const s=site();s.state.results.linked.push({...select,url,libraryComplete:false});
 const p=await s.prepare();p.before=(await s.query()).before;
 const {completedAt,note,completionBefore,...input}=p;
 const op='records.associateEngineeringResult';
 await assert.rejects(s.run(op,{...input,url:url+'-different'}),e=>e.code==='VERSION_CONFLICT');
 assert.equal((await s.run(op,input)).noChange,true);assert.equal(s.posts.length,0);
});