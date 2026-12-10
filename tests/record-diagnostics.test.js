import assert from 'node:assert/strict';
import test from 'node:test';
import {ApiAdapter} from '../extension/api.js';
import {readBatchRequest} from '../browser/modules/domains.mjs';

const user='Fixture user',session={actor:user,username:'fixture',role:'user'};
const run=(api,op,params,mode='execute')=>api.run({id:'diagnostics',op,params},{mode,requestId:'fixture'});
function fixture(read){
 const writes=[];
 const api=new ApiAdapter(async(path,method='GET',body)=>{
  if(method!=='GET'){writes.push({path,body});throw Error('synthetic fixture must not receive a write');}
  return structuredClone(path==='/api/session'?session:await read(path));
 });
 return {api,writes};
}

test('task schedule separates effective node date, original date and review submission from completion',async()=>{
 const task={id:'T',number:'T-1',projectId:'P',status:'待验收',plannedDate:'2001-12-01',plannedDateSource:'项目节点',
  targetDate:'2001-12-31',projectNodeDate:'2001-12-01',completedAt:'',projectPlanId:'G',projectNodeId:'3',
  projectNodeName:'验收',projectNodeLinks:[{id:'3',name:'验收',isKey:true}]};
 let completion={enabled:true,task,review:{state:'pending',cycle:2,completion_date:'2001-12-28'},canSubmit:false,approver:true};
 const {api,writes}=fixture(path=>{
  if(path==='/api/records/tasks')return [task];
  if(path==='/api/records/tasks/T/completion'){
   if(completion===null)throw Object.assign(Error('private'),{code:'PERMISSION_DENIED'});
   return completion;
  }
  if(path==='/api/work-tasks?page=1&size=50')return {items:[{planId:'G',from:'2',to:'3',dueDate:'2099-12-25',completedAt:''}],total:1,page:1,size:50};
  assert.fail(path);
 });
 const get=()=>run(api,'records.taskSchedule',{taskId:'T'}).then(r=>r.data);
 const record=await get();
 assert.equal(record.kind,'record_task');assert.equal(record.effectiveDate,'2001-12-01');assert.equal(record.dateSource,'项目节点');
 assert.equal(record.originalTargetDate,'2001-12-31');assert.equal(record.actualCompletionDate,null);assert.equal(record.overdue,true);
 assert.deepEqual(record.linkedCompletionNode,{id:'3',name:'验收',planId:'G'});
 assert.equal(record.completion.reviewDate,'2001-12-28');assert.equal(record.completion.reviewState,'pending');
 assert.equal(record.completion.approver,true);assert.deepEqual(record.completion.availableActions,['reject','approve']);
 const edge=(await run(api,'records.workPage',{})).data.items[0].deadlineDiagnosis;
 assert.equal(edge.kind,'plan_edge');assert.equal(edge.effectiveDate,'2099-12-25');assert.equal(edge.overdue,false);
 assert.equal(edge.dateSource,'work-tasks.dueDate');assert.equal(edge.linkedCompletionNode,undefined);
 task.status='已完成';task.completedAt='2001-12-28';
 completion.review.state='approved';completion.events=[{cycle:2,action:'approve',actor:'Fixture approver'}];
 const completed=await get();assert.equal(completed.overdue,false);assert.equal(completed.completion.approvedBy,'Fixture approver');
 assert.deepEqual(completed.completion.availableActions,[]);
 completion=null;
 assert.deepEqual((await get()).completion,{status:'unknown',code:'PERMISSION_DENIED',availableActions:[]});
 assert.deepEqual(writes,[]);
});

test('stage diagnosis and write preflight use official project scope and distinguish server blockers from unknowns',async()=>{
 const reasons=[{label:'缺任务',evidence:'类型：测试任务'}];
 const rows=[{projectId:'P',step:'tasks',qualityReasons:reasons,qualityBlocked:true,canSubmit:true},
  {projectId:'P',step:'keys',blocker:'需选择关键节点',canSubmit:true,display:[0,0,0,0,0,'暂不可提交','站点证据']},
  {projectId:'P',step:'plan',canSubmit:false}, {projectId:'P',step:'codex',status:'missing'}];
 let visible=true;
 const {api,writes}=fixture(path=>{
  if(path==='/api/records/projects?id=P')return {id:'P',number:'PRJ + 1'};
  assert.equal(path,'/api/records/project-todos?projectNumber=PRJ+%2B+1&confirmations=1&page=1');
  return {items:visible?rows:[],approver:true};
 });
 const read=stage=>run(api,'records.projectStageStatus',{projectId:'P',stage}).then(r=>r.data);
 assert.doesNotThrow(()=>readBatchRequest({items:[{op:'records.projectStageStatus',params:{projectId:'P',stage:'keys'}},{op:'records.taskSchedule',params:{taskId:'T'}}]}));
 const keys=await read('keys');assert.equal(keys.status,'blocked');assert.equal(keys.blocker,'需选择关键节点');
 assert.equal(keys.serverDetail,'站点证据');assert.deepEqual(keys.qualityReasons,reasons);
 const tasks=await read('tasks');assert.equal(tasks.status,'blocked');assert.deepEqual(tasks.qualityReasons,reasons);
 assert.equal((await read('plan')).status,'unknown');
 const write=(before,version,mode)=>run(api,'records.submitProjectStage',{projectId:'P',stage:'keys',before,version},mode);
 for(const mode of ['preview','execute'])await assert.rejects(write(keys.before,0,mode),
  e=>e.code==='PERMISSION_DENIED'&&e.diagnostic?.blocker===keys.blocker&&e.outcome==='not_executed');
 delete rows[1].blocker;rows[0].qualityReasons=[];
 const ready=await read('keys');assert.deepEqual(ready.availableActions,['submit']);
 assert.equal((await write(ready.before,0,'preview')).data.diagnosis.status,'ready');
 await assert.rejects(write(ready.before,1,'execute'),{code:'VERSION_CONFLICT',outcome:'not_executed'});
 rows[1].latest={id:3,status:'approved'};assert.deepEqual((await read('keys')).availableActions,['reject']);
 visible=false;assert.equal((await read('keys')).status,'unknown');assert.deepEqual(writes,[]);
});

test('task form previews customer FPGA models as real names, validates source choices and rejects unknown production format',async()=>{
 const {api,writes}=fixture(path=>{
  if(path==='/api/records/meta')return {types:['FPGA工程','生产任务','产品及业务'],users:[user],wxPeople:[{number:'WX-SYN',name:'Fixture'}]};
  if(path==='/api/records/projects')return [{id:'P'}];
  assert.fail(path);
 });
 const customer={projectId:'P',type:'FPGA工程',subject:'Fixture',owner:user,boardSource:'customer',boardName:'Customer-Z',wxNumber:'WX-SYN'};
 const create=(payload,mode='preview')=>run(api,'records.submit',{kind:'task',action:'create',payload},mode);
 const preview=(await create(customer)).data;
 assert.equal(preview.taskForm.boardNameLabel,'客户板卡名称或型号');
 assert.equal(preview.after.payload.boardName,'Customer-Z');assert.equal(preview.after.payload.boardSource,'customer');
 assert.equal(preview.after.payload.wxNumber,'WX-SYN');
 const {boardSource,boardName,...base}=customer;
 const absent=(await create({...base,boardSource:'none'})).data;
 assert.equal(absent.after.payload.boardName,undefined);assert.equal(absent.taskForm.boardNameLabel,null);
 for(const mode of ['preview','execute']){
  await assert.rejects(create({...customer,boardName:''},mode),{code:'INVALID_SCHEMA',outcome:'not_executed'});
  await assert.rejects(create({...customer,boardSource:'company'},mode),{code:'INVALID_SCHEMA',outcome:'not_executed'});
  await assert.rejects(create({...customer,boardSource:'none'},mode),{code:'INVALID_SCHEMA',outcome:'not_executed'});
  await assert.rejects(create({...customer,wxNumber:'UNKNOWN'},mode),{code:'INVALID_SCHEMA',outcome:'not_executed'});
  await assert.rejects(create({...customer,type:'生产任务'},mode),{code:'UNSUPPORTED_BY_SITE',outcome:'not_executed'});
  await assert.rejects(create({...base,type:'生产任务',boardName},mode),{code:'UNSUPPORTED_BY_SITE',outcome:'not_executed'});
 }
 assert.equal((await create({...base,type:'产品及业务',boardName})).data.after.payload.boardName,boardName);
 assert.deepEqual(writes,[]);
});