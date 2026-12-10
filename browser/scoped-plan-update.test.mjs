import test from 'node:test';
import assert from 'node:assert/strict';
import {Executor} from '../extension/core.js';
import {McpGate} from '../extension/mcp-policy.js';
import {HistoryManager} from '../extension/history.js';
import {scopedPlanUpdate,validateScopedPlan} from '../extension/scoped-plan-update.js';
import {domains,domainRequest} from './modules/domains.mjs';
import {multi} from './modules/multi.mjs';
import {executePreview,writeStatus} from './bridge.mjs';

async function fixture(){
 const current={version:2,title:'合成计划',planNumber:'QA',planOwner:'甲',start:'2026-12-01',deadline:'2026-12-15',baseline:null,positions:{},
  nodes:[{id:'a',name:'开始',content:'临时备注'},{id:'b',name:'前置完成'},{id:'c',name:'下一节点',owner:'乙'}],
  edges:[{from:'a',to:'b',upper:'1-1-1',executor:'甲',completedAt:''},{from:'b',to:'c',upper:'2-2-2',executor:'乙',completedAt:''}]};
 let record={id:'PLAN',revision:2,current,review:{status:'modified'},forecastDate:'2026-12-14',projectGroupId:'p'};
 const session={accountId:'fixture',username:'qa',actor:'甲',role:'user',mustChangePassword:false,pagePlanId:'PLAN',tabId:42};
 const state={session,posts:[],record:()=>record,auto:true,authorized:true,time:10,review:'approved',afterPost:()=>{},onAutoReview:()=>{},cache:new Map()};
 const store={async get(key){return structuredClone(state.cache.get(key));},async set(key,value){state.cache.set(key,structuredClone(value));}};
 const request=async(path,method='GET',body)=>{
  if(path==='/api/session')return {...session};
  if(path==='/api/plans/PLAN'&&method==='GET')return structuredClone(record);
  assert.equal(method,'POST');assert.equal(body.baseRevision,record.revision);
  state.posts.push(path);record={...record,revision:record.revision+1};
  if(path.endsWith('/submit')){
   record.review={status:state.review};if(state.review==='approved')record.current={...record.current,baseline:{confirmedAt:'2026-12-10',forecastDate:record.forecastDate}};
  }else record.current=structuredClone(body.current);
  await state.afterPost(path,record);return {revision:record.revision};
 };
 const history=new HistoryManager(store,request),older=structuredClone(record);
 older.revision--;older.current.nodes[0].content='原备注';
 const snapshot=record=>({kind:'active',revision:record.revision,record});
 await history.save(session.actor,{schema:1,entries:[{historyId:'note-1',operations:[{id:'note',op:'node.update'}],reversibleState:'reversible',before:{PLAN:snapshot(older)},after:{PLAN:snapshot(record)}}],cursor:1,expected:{PLAN:snapshot(record)},pending:null});
 const inspect=async()=>{if(!state.authorized)throw Error('authority revoked');return {...session};};
 const executor=new Executor(store,async(step,env,context)=>{
  validateScopedPlan(step);
  return scopedPlanUpdate(step,env,{identity:inspect,autoReview:async()=>{state.onAutoReview();return state.auto;},guard:context?.guard,request,history:{
    list:(...args)=>history.list(...args),preview:(...args)=>history.preview(...args),
    restore:(actor,role,token,requestId,beforeRestoreSubmit)=>new HistoryManager(store,request,{beforeRestoreSubmit}).restore(actor,role,{reviewToken:token},requestId,'undo')},
    analyse:async plan=>({available:true,completionRate:plan.edges[0].completedAt?34:0})});
 },{context:(_env,guard)=>({guard})});
 state.gate=new McpGate((c,g)=>executor.run(c,g),async()=>({...await inspect(),account:session.actor,id:record.id,revision:record.revision,review:record.review.status}),()=>state.time);
 const args={accountId:'fixture',op:'plan.scopedUpdate',target:{id:'PLAN',version:2},tabId:42,params:{actions:[
  {op:'history.undo',id:'undo',dependsOn:[],historyId:'note-1',nodeId:'a',before:'临时备注',after:'原备注'},
  {op:'review.submit',id:'submit',dependsOn:['undo']},
  {op:'progress.complete',id:'record',dependsOn:['submit'],date:'2026-12-10',edges:[{fromNodeId:'a',toNodeId:'b'}]}
 ]}};
 state.command=domainRequest(domains.find(tool=>tool.name==='mdy_plan'),args).args.command;
 state.preview=()=>state.gate.handle({kind:'preview',id:'first',command:state.command});
 state.execute=(approval='同意上述三个动作')=>state.gate.handle({kind:'execute',previewJobId:'first',approval});
 return state;
}

test('one genuine browser preview authorizes the fixed chain with fresh versions and an unsent final draft',async()=>{
 const f=await fixture(),preview=await f.preview();
 assert.equal(preview.previewJobId,'first');assert.deepEqual(f.posts,[]);
 assert.equal(preview.result.steps[0].data.actions[2].priorDates[0].date,'');
 await assert.rejects(f.execute(' '));assert.deepEqual(f.posts,[]);
 const result=await f.execute(),data=result.steps[0].data;
 assert.equal(writeStatus(result),'success',JSON.stringify(result));
 assert.deepEqual(f.posts,['/api/plans/PLAN/import','/api/plans/PLAN/submit','/api/plans/PLAN/change']);
 assert.deepEqual(data.parts.map(p=>[p.id,p.status,p.revision]),[['undo','applied',3],['submit','applied',4],['record','applied',5]]);
 assert.equal(f.record().current.nodes[0].content,'原备注');
 assert.deepEqual(f.record().current.edges.map(e=>e.completedAt),['2026-12-10','']);
 assert.equal(data.draft.sent,false);assert.equal(data.draft.completionPercent,34);assert.equal(data.draft.forecastDate,'2026-12-14');
 assert.equal(data.draft.source.revision,5);assert.equal(data.draft.nextMilestone.owner,'乙');
 assert.match(data.draft.text,/34%.*2026-12-14/);
 await assert.rejects(f.execute(),{code:'PREVIEW_EXPIRED'});assert.equal(f.posts.length,3);
});

test('missing support, incorrect history, bad dependency or unconfirmed set cannot obtain an executable preview',async()=>{
 for(const mutate of [f=>f.auto=false,f=>f.command.steps[0].params.actions[0].historyId='other',
  f=>f.command.steps[0].params.actions[2].dependsOn=['undo'],f=>f.command.steps[0].params.actions[2].edges=[{fromNodeId:'b',toNodeId:'c'}],
  f=>f.command.steps[0].params.actions[2].date='2026-02-30']){
  const f=await fixture();mutate(f);assert.equal((await f.preview()).status,'failed');
  await assert.rejects(f.execute(),{code:'PREVIEW_EXPIRED'});assert.deepEqual(f.posts,[]);
 }
});

test('derived forecast can change during approved scheduling steps; draft uses the final readback',async()=>{
 const f=await fixture();await f.preview();
 f.afterPost=(path,record)=>{
  if(path.endsWith('/submit'))record.forecastDate='2026-12-16';
  if(path.endsWith('/change'))record.forecastDate='2026-12-18';
 };
 const result=await f.execute(),data=result.steps[0].data;
 assert.equal(writeStatus(result),'success');assert.equal(data.draft.forecastDate,'2026-12-18');
 assert.deepEqual(data.draft.work,{completed:1,remaining:1,scope:'non_dummy_plan_edges'});
});

test('no direct executor call, changed version or revoked scope can use the confirmation',async()=>{
 const f=await fixture();await f.preview();f.record().revision++;
 await assert.rejects(f.execute(),{code:'VERSION_CONFLICT',outcome:'not_executed'});assert.deepEqual(f.posts,[]);
 const g=await fixture();await g.preview();const p=g.gate.previews.get('first');
 const raw=await g.gate.run({...p.command,mode:'execute'});
 assert.equal(raw.steps[0].code,'SCOPED_CONFIRMATION_REQUIRED');assert.deepEqual(g.posts,[]);
 const h=await fixture();await h.preview();h.authorized=false;
 await assert.rejects(h.execute(),{outcome:'not_executed'});assert.deepEqual(h.posts,[]);
});

test('changed support and pending approval stop without dispatching downstream; late uncertainty keeps original IDs',async()=>{
 for(const [kind,configure,expected,count] of [
  ['support',f=>{f.afterPost=path=>{if(path.endsWith('/import'))f.auto=false;};},'stopped',1],
  ['role',f=>{f.onAutoReview=()=>{if(f.posts.length)f.session.role='admin';};},'stopped',1],
  ['scope',f=>{f.onAutoReview=()=>{if(f.posts.length)f.authorized=false;};},'stopped',1],
  ['new revision',f=>{f.onAutoReview=()=>{if(f.posts.length)f.record().revision++;};},'stopped',1],
  ['pending',f=>{f.review='submitted';},'pending',2],
  ['expiry',f=>{f.afterPost=path=>{if(path.endsWith('/import'))f.time+=300001;};},'unconfirmed',1],
  ['lost',f=>{f.afterPost=path=>{if(path.endsWith('/submit'))throw Object.assign(Error('lost write response'),{code:'NETWORK_ERROR'});};},'unconfirmed',2],
  ['impact',f=>{f.afterPost=(path,record)=>{if(path.endsWith('/submit'))record.current.title='outside scope';};},'unconfirmed',2]
 ]){
  const f=await fixture();await f.preview();configure(f);
  const r=await f.execute();assert.equal(r.requestId,f.command.requestId);assert.equal(writeStatus(r),expected,kind);
  assert.equal(f.posts.length,count,kind);assert.equal(r.steps[0].data.draft,undefined);
  await assert.rejects(f.execute(),{code:'PREVIEW_EXPIRED'});assert.equal(f.posts.length,count,kind);
 }
});

test('workspace batch keeps uncertain original references and does not include the dispatched scope in continuation',async()=>{
 const f=await fixture(),preview=await f.preview();
 const mock=async(_cfg,op,args)=>{
  if(op==='xutu_execute'){await f.execute();return {jobId:args.jobId,status:'dispatched'};}
  throw Error('lost relay response');
 };
 const previewItem={accountId:'fixture',previewJobId:'first'};
 const row=await multi({items:[previewItem],approval:'确认',allowReview:true},id=>id,{
  load:async()=>preview,execute:(cfg,p,options)=>executePreview(cfg,p,{...options,invoke:mock})});
 assert.equal(row.results[0].status,'dispatched');assert.ok(row.groups.uncertain[0].jobId);
 assert.equal(row.groups.uncertain[0].requestId,f.command.requestId);
 assert.deepEqual(row.continuation,[]);assert.equal(f.posts.length,3);
});