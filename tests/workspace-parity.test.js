import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ApiAdapter} from '../extension/api.js';
import {Executor} from '../extension/core.js';
import {McpGate,checked} from '../extension/mcp-policy.js';
import {workspacePath} from '../extension/workspace.js';
import {readBatchRequest} from '../browser/modules/domains.mjs';
import {workflow,workflowTool} from '../browser/modules/workflow.mjs';
import {envelope,memory} from './v25-helpers.js';

const session={actor:'TEST_USER',username:'fixture'};
const step=(op,params={})=>({id:op,op,params});
const pathOf=url=>new URL(url,'https://example.invalid');
const read=(api,op,params)=>api.run(step(op,params),{mode:'execute'}).then(r=>r.data);
const fixture=handler=>new ApiAdapter((url,method='GET',body)=>{
  assert.equal(method,'GET');assert.equal(body,undefined);
  return url==='/api/session'?session:handler(pathOf(url));
});

test('server grids send original column keys and use server order, full-filter totals, facets and sums',async()=>{
  const routes={'records.projectPage':'/api/records/projects','records.taskPage':'/api/records/tasks',
    'records.planPage':'/api/plans','records.workPage':'/api/work-tasks'};
  const rows=[{id:'A',cells:{2:'Alpha',5:''},units:3},{id:'B',cells:{2:'Beta',5:''},units:5},
    {id:'C',cells:{2:'Other',5:''},units:7},{id:'D',cells:{2:'Alpha',5:'X'},units:8}];
  const facets={2:['Alpha','Beta','Other'],5:['','X']};
  for(const [op,path] of Object.entries(routes)){
    const api=fixture(url=>{
      assert.equal(path,url.pathname);
      const columns=JSON.parse(url.searchParams.get('columns')??'{}');
      const matches=rows.filter(row=>Object.entries(columns).every(([key,values])=>values.includes(row.cells[key])));
      const sort=url.searchParams.get('columnSort');
      if(sort){assert.match(sort,/^2:(asc|desc)$/);matches.sort((a,b)=>a.cells[2].localeCompare(b.cells[2])*(sort==='2:desc'?-1:1));}
      const size=Number(url.searchParams.get('size')),page=Number(url.searchParams.get('page'));
      return {items:matches.slice((page-1)*size,page*size),total:matches.length,page,pageSize:size,facets,sums:{8:matches.reduce((n,r)=>n+r.units,0)}};
    });
    const params={size:1,columns:{2:['Alpha','Beta'],5:['']},columnSort:'2:desc'};
    const first=await read(api,op,params),second=await read(api,op,{...params,page:2});
    assert.equal(first.items[0].id,'B');assert.equal(second.items[0].id,'A');assert.equal(second.page,2);
    assert.equal(second.total,2);assert.deepEqual(first.facets,facets);assert.deepEqual(first.sums,{8:8});
    assert.equal((await read(api,op,{columns:{2:[]}})).total,0);
    assert.equal((await read(api,op,{columns:{},columnSort:''})).total,4);
    assert.equal((await read(api,op,{...params,columnSort:'2:asc'})).items[0].id,'A');
  }
  for(const params of [{urgent:true},{columns:[]},{columns:'{}'},{columns:{owner:['A']}},{columns:{'01':['A']}},
    {columns:{2:[true]}},{columns:{2:['A','A']}},{columnSort:'2:reverse'},{columnSort:'2:asc&size=1'}])
    assert.throws(()=>checked(envelope([step('records.taskPage',params)])),{code:'INVALID_SCHEMA'});
  for(const [op,params] of [['records.taskPage',{projectId:'Q&admin=1'}],['records.projectPage',{planFilter:'linked',coverage2:'active',statsGroup:'fixture'}],
    ['records.planPage',{group:'owner',sort:'title-asc',assistant:'QA'}],['records.workPage',{executor:'QA',projectKind:'unassigned',from:'2026-12-01'}]]){
    const query=pathOf(workspacePath(op,params)).searchParams;
    for(const [key,value] of Object.entries(params))assert.equal(query.get(key),value);
    assert.equal(query.get('admin'),null);
  }
  await assert.rejects(read(fixture(()=>[]),'records.taskPage',{columns:{2:['A']}}),{code:'INVALID_SITE_DATA'});
  assert.equal(workspacePath('records.availableNumbers',{kind:'JH'}),'/api/number-claims/options?kind=JH');
});

test('summary dates and project kind survive without size; todos preserve scoped pending statistics and legacy form',async()=>{
  for(const [op,path] of [['records.summary','/api/records/summary'],['records.overdue','/api/work-tasks/overdue-summary']]){
    const expected={projectKind:'internal',from:'2026-12-01',to:'2026-12-07',...(op==='records.summary'?{field:'completed'}:{})};
    await read(fixture(url=>{assert.equal(url.pathname,path);assert.deepEqual(Object.fromEntries(url.searchParams),expected);return {rows:[]};}),op,expected);
  }
  const api=fixture(url=>{
    assert.equal(url.pathname,'/api/records/project-todos');
    if(!url.search)return {rows:[{id:'legacy'}],pending:9};
    const q=url.searchParams;
    const columns=JSON.parse(q.get('columns')??'{}');
    const scoped=q.get('projectNumber')==='PRJ-FIXTURE';
    assert.equal(q.get('page'),'1');assert.equal(q.get('size'),'100');
    const drill=q.get('pendingOnly')==='1';
    if(drill)assert.deepEqual(columns,{2:['TEST_USER'],3:['项目经理']});
    return {items:[],total:drill?0:scoped?3:23,page:1,pageSize:100,facets:{},sums:{},pending:scoped?2:9,
      handlerSummary:[{handler:'TEST_USER',count:scoped?2:9}],approver:false};
  });
  assert.equal((await read(api,'records.projectTodos')).rows[0].id,'legacy');
  const params={projectNumber:'PRJ-FIXTURE',pendingOnly:true,columns:{2:['TEST_USER'],3:['项目经理']}};
  const drill=await read(api,'records.projectTodos',params);
  assert.equal(drill.total,0);assert.equal(drill.pending,2);assert.equal(drill.handlerSummary[0].count,2);
  assert.equal((await read(api,'records.projectTodos',{projectNumber:params.projectNumber,pendingOnly:false})).total,3);
  assert.equal((await read(api,'records.projectTodos',{page:1})).pending,9);
});

test('review and board paging apply to the visible list with website search fields and no write fallback',async()=>{
  const requests=Array.from({length:104},(_,i)=>({id:`R${i}`,kind:'task',status:'pending',applicant:'Reviewer Test',canReview:i===103,payload:{boardName:'QA Board'}}));
  requests.push({id:'ignored',kind:'project',status:'approved',payload:{shortName:'QA Board'}});
  const items=[{kind:'CO',number:'CO0001',versions:[{name:'QA One'}],canEdit:false},{kind:'BR',number:'BR0001',versions:[{name:'QA Two'}]}];
  const api=fixture(url=>{
    assert(!url.search);
    if(url.pathname==='/api/records/requests')return requests;
    if(url.pathname==='/api/boards')return {categories:{CO:'核心板',BR:'底板'},items};
    assert.fail(url.pathname);
  });
  const review=await read(api,'records.requestPage',{page:2,kind:'task',status:'pending',q:' QA BOARD '});
  assert.equal(review.total,104);assert.equal(review.pageSize,100);assert.equal(review.items.length,4);
  assert.equal(review.items[0].id,'R100');assert.equal(review.items.at(-1).canReview,true);
  assert.equal((await read(api,'records.requests')).length,105);
  assert.equal((await read(api,'records.requestPage',{q:'reviewer test'})).total,104);
  assert.equal((await read(api,'records.requestPage',{page:10,q:'no match'})).page,1);
  const boards=await read(api,'records.boardPage',{page:2,size:1,q:' qa '});
  assert.equal(boards.scope,'server_returned_visible_list');assert.equal(boards.total,2);assert.equal(boards.items[0].number,'BR0001');
  assert.equal((await read(api,'records.boardPage',{kind:'CO',q:'co000'})).items[0].canEdit,false);
  assert.equal((await read(api,'records.boardPage',{kind:'JH'})).total,0);
  assert.equal(boards.categories.CO,'核心板');
});

test('submission review grid has its own fixed, paged server query and preserves server totals',async()=>{
  const calls=[];
  const api=fixture(url=>{
    calls.push(url.pathname);
    assert.equal(url.pathname,'/api/records/project-todos');
    const q=url.searchParams;
    assert.equal(q.get('reviewOnly'),'1');
    for(const key of ['size','projectNumber','pendingOnly'])assert.equal(q.get(key),null);
    const page=Number(q.get('page'));
    if(page===2){
      assert.deepEqual(JSON.parse(q.get('columns')),{1:['keys','tasks'],4:['active']});
      assert.equal(q.get('columnSort'),'3:desc');
    }else{
      assert.equal(page,1);assert.equal(q.get('columns'),null);assert.equal(q.get('columnSort'),null);
    }
    return {items:[{projectId:'P',step:'keys',latest:{status:'approved',actor:'TEST_USER'}}],page,pageSize:100,
      total:page===2?103:220,facets:{1:['keys','tasks','plan']},sums:{}};
  });
  const op='records.projectSubmissionPage',params={page:2,columns:{1:['keys','tasks'],4:['active']},columnSort:'3:desc'};
  const gate=new McpGate(c=>new Executor(memory(),(s,e)=>api.run(s,e)).run(c),async()=>session);
  const response=await gate.handle({kind:'read',command:readBatchRequest({items:[{op,params}]})});
  assert.deepEqual(response.steps[0].data,{items:[{projectId:'P',step:'keys',latest:{status:'approved',actor:'TEST_USER'}}],page:2,pageSize:100,
    total:103,facets:{1:['keys','tasks','plan']},sums:{}});
  assert.equal((await read(api,op,{columns:{},columnSort:''})).total,220);
  assert.equal(calls.length,2);
  for(const params of [{reviewOnly:false},{projectNumber:'P'},{pendingOnly:true},{size:20}])
    assert.throws(()=>readBatchRequest({items:[{op,params}]}),{code:'INVALID_SCHEMA'});
  await assert.rejects(read(fixture(()=>[]),op),{code:'INVALID_SITE_DATA'});
  let deniedCalls=0;
  await assert.rejects(read(fixture(()=>{deniedCalls++;throw Object.assign(Error('denied'),{code:'PERMISSION_DENIED'});}),op),{code:'PERMISSION_DENIED'});
  assert.equal(deniedCalls,1);
});

test('Codex reads preserve site matching and truncation without calling refresh',async()=>{
  const item={id:'P',referenceNumber:'JH-FIXTURE',types:{fixture:1},unknownCount:2,missingCount:3,available:true,truncated:true,
    tasks:[{types:[],title:'synthetic'}],requirements:[{type:'fixture',taskIds:[]}]};
  const api=fixture(url=>{
    assert.equal(url.pathname,'/api/records/project-codex');
    if(url.searchParams.has('id')){
      assert.deepEqual(Object.fromEntries(url.searchParams),{page:'1',id:'P'});
      return {items:[item],canRefresh:true};
    }
    assert.equal(url.searchParams.get('q'),'JH-FIXTURE');assert.equal(url.searchParams.get('columnSort'),'0:asc');
    assert.deepEqual(JSON.parse(url.searchParams.get('columns')),{0:['JH-FIXTURE']});
    return {items:[item],page:1,size:50,total:1,taskTypes:['fixture'],facets:{},sums:{},canRefresh:true};
  });
  assert.deepEqual((await read(api,'records.projectCodex',{q:'JH-FIXTURE',columns:{0:['JH-FIXTURE']},columnSort:'0:asc'})).items[0],item);
  assert.deepEqual((await read(api,'records.projectCodex',{id:'P'})).items[0].requirements,item.requirements);
  for(const listParams of [{q:'JH-FIXTURE'},{columns:{0:['JH-FIXTURE']}},{columnSort:'0:asc'}])
    await assert.rejects(read(api,'records.projectCodex',{id:'P',...listParams}),{code:'INVALID_SCHEMA'});
});

test('commission returns authorized view only, keeps projected amounts out of persistent logs, and fails closed',async()=>{
  const total=12345678;
  const response={p:{id:'P',kind:'customer'},keys:[{id:'N',name:'QA key'}],items:[{key:'T',label:'QA task',owner:'TEST_USER',total,paid:0,held:0,remaining:total,retention:Math.round(total*.1),available:42}],
    versions:[{id:'V',status:'pending',data:{items:[{key:'T',total,rate:1250,prior:300,stages:[{share:3333,node:'N',mode:'amount',threshold:57},{share:6667,node:'N',mode:'percent',threshold:789}]}]}}],draft:{private:'ignored'},claims:[{amount:987654321}],approver:true};
  const api=fixture(url=>{assert.equal(url.pathname,'/api/commissions/P');return response;});
  const jobs=memory(),gate=new McpGate(c=>new Executor(jobs,(s,e)=>api.run(s,e)).run(c),async()=>session);
  const command=readBatchRequest({items:[{op:'records.commissionSummary',params:{projectId:'P'}}]});
  const r=await gate.handle({kind:'read',command});
  const data=r.steps[0].data,version=data.versions[0],item=version.items[0];
  assert.equal(data.amountUnit,'fen');assert.equal(version.retention,Math.round(total*.1));
  assert.equal(data.implemented[0].available,42);
  assert.equal(item.grossProfitRateBasisPoints,1250);assert.equal(item.historicallyPaid,300);
  assert.equal(item.installments[0].keyNode,'QA key');assert.equal(item.installments[0].collectionThresholdUnit,'fen');
  assert.equal(item.installments[1].collectionThresholdUnit,'sales_basis_points');
  assert.equal(item.installments.reduce((n,p)=>n+p.periodAmount,0),total-version.retention);
  for(const key of ['approver','claims','draft'])assert(!Object.hasOwn(data,key));
  const logged=(await jobs.get('job:'+command.requestId)).result;
  assert.equal(logged.steps[0].dataOmitted,'sensitive_read');assert(!JSON.stringify(logged).includes(String(total)));
  const denied=fixture(()=>{throw Object.assign(Error(String(total)),{code:'PERMISSION_DENIED'});});
  await assert.rejects(read(denied,'records.commissionSummary',{projectId:'P'}),e=>e.code==='PERMISSION_DENIED'&&!e.message.includes(String(total)));
  let checks=0;
  const changed=new ApiAdapter(url=>url==='/api/session'?(++checks===1?session:{...session,username:'changed'}):response);
  await assert.rejects(read(changed,'records.commissionSummary',{projectId:'P'}),{code:'HISTORY_CONTEXT_MISMATCH'});
});

test('actual page bridge permits fixed GET reads and no new production write routes',async()=>{
  const calls=[];let dispatch;
  runInNewContext(readFileSync(new URL('../extension/content.js',import.meta.url),'utf8'),{
    document:{querySelectorAll:()=>[]},AbortSignal,__mdyRegisterSiteHandler:fn=>{dispatch=fn;},
    fetch:async(path,opts)=>{calls.push({path,...opts});return {ok:true,json:async()=>({})};}
  });
  const get=path=>dispatch({kind:'api',method:'GET',path});
  for(const path of [workspacePath('records.projectTodos',{pendingOnly:true}),workspacePath('records.taskPage',{q:'.*'}),
    workspacePath('records.projectSubmissionPage',{page:2,columns:{1:['keys']}}),
    '/api/boards','/api/records/project-codex?page=1','/api/commissions/P'])assert.equal((await get(path)).ok,true);
  const n=calls.length;
  for(const path of ['/api/boards','/api/boards/CO0001/versions','/api/records/project-codex','/api/records/project-codex/refresh','/api/commissions/P'])
    assert.equal((await dispatch({kind:'api',method:'POST',path})).code,'PERMISSION_DENIED');
  for(const path of ['https://example.invalid/api/boards','/api/commissions/my-tasks','/api/commissions/review-queue','/api/commissions/..'])assert.equal((await get(path)).code,'PERMISSION_DENIED');
  assert.equal(calls.length,n);
  for(const call of calls)assert.equal(call.credentials,'same-origin');
});

test('default desktop workflow discovers workspace queries and has no upload-report nudge',()=>{
  assert(workflowTool.inputSchema.properties.topic.enum.includes('workspace'));
  assert.match(workflow().workspace,/topic=workspace/);
  const text=workflow('workspace').join('\n');
  for(const op of ['records.projectSubmissionPage','records.projectCodex','records.boardPage','records.commissionSummary'])assert(text.includes(op));
  const instructionText=[JSON.stringify(workflow()),JSON.stringify(workflow('workspace')),
    ...['../browser/modules/service.mjs','../browser/modules/connection-prompt.mjs','../extension/mcp-policy.js','../docs/AI_QUICK_START.md'].map(path=>readFileSync(new URL(path,import.meta.url),'utf8'))].join('\n');
  assert.doesNotMatch(instructionText,/(?:上传|提交|发送).{0,8}(?:回报|汇报|复盘)|(?:upload|submit)\s+(?:an?\s+|the\s+)?(?:report|retrospective)/iu);
});