import test from 'node:test';
import assert from 'node:assert/strict';
import {changeCompletion} from '../extension/task-completion.js';
import {readWorkspace} from '../extension/workspace-results.js';
import {legacyWriteRefusal,HistoryManager} from '../extension/history.js';
import {writeStatus} from '../browser/bridge.mjs';

function site(){
 const session={actor:'tester',username:'sample'}, task={id:'t1',number:'T1',status:'待验收',completedAt:'',targetDate:'2027-01-01',projectNodeLinks:[{id:'n1',isKey:true}]};
 const data={enabled:true,task,review:null,canSubmit:true,approver:false};
 const posts=[];
 const request=async(path,method,body)=>{
  if(path==='/api/session')return session;
  if(path==='/api/records/tasks')return [structuredClone(task)];
  assert.equal(path,'/api/records/tasks/t1/completion');
  if(!method)return structuredClone(data);
  assert.equal(method,'POST');posts.push(body);
  if(body.action==='submit')data.review={state:'pending',completion_date:body.completedAt,cycle:(body.cycle??0)+1};
  if(body.action==='reject')data.review.state='returned';
  if(body.action==='approve'){data.review.state='approved';task.status='已完成';task.completedAt=data.review.completion_date;}
  return {};
 };
 const read=()=>readWorkspace(request,'records.taskCompletion',{taskId:'t1'},session);
 const run=(action,before,args={},mode='execute',transport=request)=>changeCompletion(transport,{params:{taskId:'t1',action,before,...args}},{mode},session);
 return {data,task,request,read,run,posts};
}
const submission={note:'成果已核对',completedAt:'2026-12-01',evidence:[]};
test('completion submit, return, resubmit and approve use the website cycle and read back both objects',async()=>{
 const s=site();let before=await s.read();
 assert.deepEqual(before.availableActions,['submit']);
 await s.run('submit',before,submission,'preview');assert.equal(s.posts.length,0);
 const submitted=await s.run('submit',before,submission);
 assert.equal(writeStatus({status:'success',steps:[{status:'success',...submitted}]}),'pending');
 s.data.approver=true;before=await s.read();
 await assert.rejects(s.run('reject',before,{note:' '}));
 await s.run('reject',before,{note:'请补充说明'});assert.equal(s.posts.at(-1).cycle,1);
 await s.run('submit',await s.read(),submission);
 const approved=await s.run('approve',await s.read());assert.equal(approved.data.after.reviewCycle,2);
 assert.deepEqual(s.posts.at(-1),{action:'approve',cycle:2,note:''});assert.deepEqual((await s.read()).availableActions,[]);
});
test('unknown state, missing permission, changed cycle, blank note and invalid date cannot dispatch',async()=>{
 const s=site(),before=await s.read();
 for(const delta of [{note:'  '},{completedAt:''},{completedAt:'2026-02-30'}])await assert.rejects(s.run('submit',before,{...submission,...delta}));
 await assert.rejects(s.run('cancel',before));await assert.rejects(s.run('approve',before));
 s.data.review={state:'returned',cycle:2};await assert.rejects(s.run('submit',before,submission));
 for(const review of [{state:'pending'},{state:'unknown',cycle:1}]){s.data.review=review;s.data.approver=true;assert.deepEqual((await s.read()).availableActions,[]);}
 assert.equal(s.posts.length,0);
});
test('explicit POST refusal differs from lost response or inconsistent readback; none are replayed',async()=>{
 for(const [phase,code,outcome] of [['post','VERSION_CONFLICT','not_executed'],['post','NETWORK_ERROR','unconfirmed'],['read','VERSION_CONFLICT','unconfirmed'],['nodes',null,'unconfirmed']]){
  const s=site(),before=await s.read();let attempts=0;
  const transport=async(p,m,b)=>{
   if(m==='POST')attempts++;
   if((phase==='post'&&m==='POST')||(phase==='read'&&attempts&& !m))throw Object.assign(Error('fixture'),{code});
   const r=await s.request(p,m,b);if(phase==='nodes'&&m==='POST')s.task.projectNodeLinks=[];return r;
  };
  await assert.rejects(s.run('submit',before,submission,'execute',transport),e=>e.outcome===outcome);assert.equal(attempts,1);
 }
});
test('only corroborated retired route refusal clears old project history for independent plan creation',async()=>{
 const step={id:'s',code:'TARGET_TRASHED',outcome:'unconfirmed',status:'failed',serverVerified:false};
 const pending={actor:'a',requestId:'old',unconfirmed:true,operations:[{op:'project.create',id:'s'}],steps:[step]};
 const result={requestId:'old',status:'failed',historySummary:{unconfirmed:true},steps:[{...step,message:'服务器 HTTP 410：旧项目组创建接口已停用'}]};
 const journal={signature:'sig',result};assert.equal(legacyWriteRefusal('a',pending,journal),true);
 assert.equal(legacyWriteRefusal('b',pending,journal),false);
 const state={pending,entries:[],cursor:0,expected:{}};
 const manager=new HistoryManager({get:async()=>structuredClone(state),set:async(_,v)=>Object.assign(state,v)},()=>assert.fail('no website request expected'),{lookupRequest:async()=>journal});
 const command={requestId:'new',steps:[{id:'new',op:'plan.create',params:{}}]};
 const message=result.steps[0].message;result.steps[0].message='请求超时';await assert.rejects(manager.prepare('a',command));assert.equal(state.pending.requestId,'old');
 result.steps[0].message=message;await manager.prepare('a',command);assert.equal(state.pending.requestId,'new');assert.equal(await manager.settled('a','old'),true);
});