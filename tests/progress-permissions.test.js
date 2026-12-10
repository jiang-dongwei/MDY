import assert from 'node:assert/strict';
import test from 'node:test';
import {McpGate} from '../extension/mcp-policy.js';
import {envelope, integrated, rename, site} from './v25-helpers.js';

const planId = 'QA-PROGRESS', path = '/api/plans/' + planId;
const date = '2026-11-02';

function isolated(access = 'assistants', op = 'progress.update', intercept) {
 const web = site();
 web.add(planId);
 const record = web.records.get(planId);
 record.current.start = '2026-11-01';
 record.current.nodes.push({id:'3', name:'验收', owner:'USER_A', content:''});
 record.current.edges[0].completedAt = record.current.start;
 record.current.edges.push({...record.current.edges[0], from:'2', to:'3', completedAt:''});
 record.current.baseline = structuredClone(record.current);
 record.review = {status:'approved'};
 web.actor = 'USER_B';
 if (access) record[access] = [web.actor];
 const {executor,history} = integrated(intercept?{
  get actor(){return web.actor;},request:(path,method='GET',body)=>intercept(web,path,method,body)
 }:web);
 const command = envelope([{id:'progress', op, target:{id:planId,version:1},
  params:{fromNodeId:'2',toNodeId:'3',actualCompleteDate:date}}]);
 const gate = new McpGate(c => executor.run(c), async () => web.actor);
 const preview = () => gate.handle({kind:'preview', id:'p', command});
 const execute = () => gate.handle({kind:'execute', previewJobId:'p', approval:'确认更新隔离计划'});
 const posts = () => web.calls.filter(c => c.method === 'POST');
 return {web, record, preview, execute, posts, command,executor,history};
}

for (const [access,op] of [['assistants','progress.update'],['collaborators','progress.complete']]) {
 test(op+' previews and reads back the authorized plan editor’s change',async()=>{
  const f=isolated(access,op), result=await f.preview();
  assert.equal(result.result.steps[0].data.after.edges[1].completedAt,date);
  assert.equal(f.posts().length,0);
  const saved=await f.execute();
  assert.equal(saved.status,'success');
  assert.equal(saved.steps[0].serverVerified,true);
  assert.equal(saved.steps[0].afterVersion,2);
  assert.equal(saved.steps[0].data.current.edges[1].completedAt,date);
  const [post]=f.posts();
  assert.equal(f.posts().length,1);
  assert.equal(post.path,path+'/change');
  assert.equal(post.body.baseRevision,1);
  assert.ok(post.body.operation);
  assert.ok(f.web.calls.slice(f.web.calls.indexOf(post)+1).some(c=>c.method==='GET'&&c.path===path));
  assert.ok(!f.web.calls.some(c=>c.path.startsWith('/api/work-tasks')));
 });
}

test('edge.update refuses completion dates even inside plan.batch; four actual dates use one approved revision',async()=>{
 const f=isolated('collaborators','progress.complete');
 const current=f.record.current;
 for(const n of ['4','5']){current.nodes.push({id:n,name:'node '+n,content:'',owner:''});current.edges.push({...current.edges[1],from:String(Number(n)-1),to:n});}
 current.baseline=structuredClone({...current,baseline:null});f.record.forecastDate='2026-11-20';
 const updates=current.edges.map((e,i)=>({fromNodeId:e.from,toNodeId:e.to,actualCompleteDate:`2026-11-0${i+2}`}));
 const step=f.command.steps[0];step.op='plan.batch';step.params={changes:updates.map(params=>({op:'edge.update',params}))};
 await assert.rejects(f.preview,/progress.complete/);assert.equal(f.posts().length,0);
 const baseline=structuredClone(current.baseline);step.op='progress.complete';step.params={updates:updates.toReversed()};
 assert.equal((await f.preview()).previewJobId,'p');assert.equal(f.posts().length,0);
 const saved=await f.execute();assert.equal(saved.status,'success');assert.equal(f.posts().length,1);
 const record=saved.steps[0].data;assert.deepEqual(record.current.edges.map(e=>e.completedAt),updates.map(x=>x.actualCompleteDate));
 assert.deepEqual(record.current.baseline,baseline);assert.equal(record.review.status,'approved');assert.equal(record.forecastDate,'2026-11-20');
});

test('viewer is refused and revocation after preview prevents execution',async()=>{
 const viewer=isolated(null);
 const denied=await viewer.preview();
 assert.equal(denied.steps[0].code,'PERMISSION_DENIED');
 assert.equal(denied.steps[0].outcome,'not_executed');
 assert.equal(viewer.posts().length,0);
 const f=isolated();
 assert.equal((await f.preview()).previewJobId,'p');
 f.record.assistants=[];
 assert.equal((await f.execute()).steps[0].code,'PERMISSION_DENIED');
 assert.equal(f.posts().length,0);
});

for (const race of ['permission','revision','readback']) {
 test('server '+race+' change cannot produce a false success',async()=>{
  const f=isolated();
  await f.preview();
  f.web.beforePost=(endpoint,body)=>{
   assert.equal(endpoint,path+'/change');
   if(race==='permission') f.record.assistants=[];
   if(race==='revision') f.record.revision++;
   if(race==='readback') body.current.edges[1].completedAt='';
  };
  const result=await f.execute();
  assert.equal(result.steps[0].code,{permission:'PERMISSION_DENIED',revision:'VERSION_CONFLICT',readback:'SERVER_NOT_CONFIRMED'}[race]);
  assert.equal(f.posts().length,1);
  assert.equal(f.record.current.edges[1].completedAt,'');
 });
}

test('preview enforces date picker availability and predecessor dates',async()=>{
 for (const change of [f=>{f.record.review.status='submitted';},f=>{f.record.current.baseline=null;},
  f=>{f.record.current.edges[0].completedAt='';},f=>{f.record.current.edges[0].completedAt='2026-11-03';}]) {
  const f=isolated();
  change(f);
  assert.equal((await f.preview()).steps[0].code,'INVALID_SCHEMA');
  assert.equal(f.posts().length,0);
 }
 const f=isolated();
 f.record.current.edges[1].completedAt=date;
 f.command.steps[0].params.actualCompleteDate='';
 await f.preview();
 assert.equal((await f.execute()).steps[0].data.current.edges[1].completedAt,'');
});

test('verified dates with a website forecast recalculation clear history hold for the next write',async()=>{
 const f=isolated('collaborators','progress.complete');
 f.record.forecastDate='2026-11-20';
 f.record.current.nodes.push({id:'4',name:'交付',content:'',owner:''});
 f.record.current.edges.push({...f.record.current.edges[1],from:'3',to:'4'});
 const impact=(await f.preview()).result.steps[0].data.collateralImpact;
 assert.equal(impact.planId,planId);
 assert.equal(impact.revision,1);
 assert.equal(impact.reviewStatus,'approved');
 assert.deepEqual(impact.graph.actualDates,[{from:'2',to:'3',before:null,after:date}]);
 assert.deepEqual(impact.graph.predecessorCompletion,[{from:'3',to:'4',beforeAllCompleted:false,afterAllCompleted:true}]);
 assert.deepEqual(impact.forecast,{source:'plan.forecastDate',status:'unknown',before:'2026-11-20',after:null,changed:null});
 assert.deepEqual(impact.siteChecks.overdue,{status:'unknown'});
 assert.equal(f.posts().length,0);
 f.web.beforePost=()=>{f.record.forecastDate='2026-11-18';};
 const result=await f.execute(),[step]=result.steps;
 assert.equal(step.serverVerified,true);
 assert.equal(step.verification.businessVerified,true);
 assert.deepEqual(step.derivedChanges.forecastDate,{source:'plan.forecastDate',status:'observed',before:'2026-11-20',after:'2026-11-18',changed:true});
 assert.equal(result.historySummary.unconfirmed,false);
 assert.equal((await f.history.list(f.web.actor)).pending,null);
 f.web.beforePost=undefined;f.web.add('NEXT');
 assert.equal((await f.executor.run(envelope([rename('NEXT','Next independent write',1)]))).status,'success');
 assert.equal(f.posts().length,2);
});

test('forecast not returned is unknown, not a guessed change or an unconfirmed date write',async()=>{
 const f=isolated();await f.preview();
 f.web.beforePost=()=>{f.record.forecastDate='2026-11-18';};
 const result=await f.execute();
 assert.equal(result.status,'success');assert.equal(result.historySummary.unconfirmed,false);
 assert.deepEqual(result.steps[0].derivedChanges.forecastDate,{source:'plan.forecastDate',status:'unknown',before:null,after:'2026-11-18',changed:null});
});

for(const [name,code,alter] of [
 ['requested actual date is not saved','SERVER_NOT_CONFIRMED',({record})=>{record.current.edges[1].completedAt='';}],
 ['other edge changes','SERVER_NOT_CONFIRMED',({record})=>{record.current.edges[0].executor='CONCURRENT';}],
 ['configured deadline changes','SERVER_NOT_CONFIRMED',({record})=>{record.current.deadline='2026-11-28';}],
 ['same review state with a new timestamp','SERVER_NOT_CONFIRMED',({record})=>{record.review.reviewedAt='2026-11-04T08:00:00Z';}],
 ['plan group changes','SERVER_NOT_CONFIRMED',({record})=>{record.projectGroupId='OTHER';}],
 ['concurrent edit advances revision','SERVER_NOT_CONFIRMED',({record})=>{record.revision++;}],
 ['wrong plan from readback','SERVER_NOT_CONFIRMED',({record})=>{record.id='OTHER';}],
 ['wrong plan in receipt','SERVER_NOT_CONFIRMED',({receipt})=>{receipt.id='OTHER';}],
 ['receipt not at the next revision','SERVER_NOT_CONFIRMED',({record,receipt})=>{receipt.revision=++record.revision;}],
 ['POST times out after being applied','NETWORK_ERROR',()=>{throw Object.assign(Error('timeout'),{code:'NETWORK_ERROR'});}],
 ['readback is denied after successful POST','PERMISSION_DENIED',({afterPost})=>{afterPost.failRead=true;}],
 ['readback conflicts after successful POST','VERSION_CONFLICT',({afterPost})=>{afterPost.conflict=true;}],
 ['readback is under another account','HISTORY_CONTEXT_MISMATCH',({afterPost})=>{afterPost.wrongUsername=true;}]
]){
 test(name+' keeps the progress write pending even with a forecast change',async()=>{
  const afterPost={};
  const f=isolated('collaborators','progress.complete',async(web,url,method,body)=>{
   if(url===path&&method==='GET'&&(afterPost.failRead||afterPost.conflict)){
    const code=afterPost.failRead?'PERMISSION_DENIED':'VERSION_CONFLICT';
    throw Object.assign(Error(code),{code});
   }
   const result=await web.request(url,method,body);
   if(url==='/api/session'&&afterPost.wrongUsername)return {...result,username:'ANOTHER_USER'};
   if(method==='POST'){
    const record=web.records.get(planId);record.forecastDate='2026-11-18';
    alter({record,receipt:result,afterPost});
   }
   return result;
  });
  f.record.forecastDate='2026-11-20';await f.preview();
  const result=await f.execute();
  assert.equal(result.steps[0].code,code);
  assert.equal(result.steps[0].outcome,'unconfirmed');
  assert.equal(result.steps[0].serverVerified,false);
  assert.equal(result.steps[0].derivedChanges,undefined);
  assert.equal(result.historySummary.unconfirmed,true);
  if(afterPost.wrongUsername)assert.equal(result.steps[0].diagnostic.status,'failed');
  await assert.rejects(f.executor.run(envelope(f.command.steps)),{code:'HISTORY_SNAPSHOT_INCOMPLETE'});
  assert.equal(f.posts().length,1);
 });
}

test('an intervening edit before the history snapshot still holds after a verified progress readback',async()=>{
 let afterWrite=false,reads=0;
 const f=isolated('collaborators','progress.complete',async(web,url,method,body)=>{
  if(url===path&&method==='GET'&&afterWrite&&++reads===2){
   const record=web.records.get(planId);record.current.title='Concurrent title';record.revision++;
  }
  const result=await web.request(url,method,body);
  if(method==='POST'){afterWrite=true;web.records.get(planId).forecastDate='2026-11-18';}
  return result;
 });
 f.record.forecastDate='2026-11-20';await f.preview();
 const result=await f.execute();
 assert.equal(result.steps[0].serverVerified,true);
 assert.equal(result.historySummary.unconfirmed,true);
 const state=await f.history.state(f.web.actor);
 assert.deepEqual(state.pending.errors,[{id:planId,code:'AFTER_STATE_CHANGED'}]);
 assert.equal(f.posts().length,1);
});
