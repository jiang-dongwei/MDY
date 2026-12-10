import {workspaceReads,workspacePath} from './workspace.js';
import {assert,fail,equivalent,validDate,operationId} from './core.js';
import {nodePermission,todoPermission,permission,recordReviewPermission,recordSubmissionPermission} from './permissions.js';
import {changeProjectTaskType} from './project-task-types.js';

import {changeCompletion} from './task-completion.js';
import {runEngineering} from './engineering-results.js';
import {isProductionTask,matchProduction,planProductionEvidence,taskProductionEvidence} from './plan-relations.js';
import {nodeLinkImpact,recordLinkImpact} from './plan-impact.js';
import {projectStagePage,projectTodoItems,stageDiagnosis,taskAssociation} from './record-diagnostics.js';
import {validateTaskForm} from './task-form.js';

export const recordReads = {...workspaceReads,'records.meta':'/api/records/meta','records.projects':'/api/records/projects','records.tasks':'/api/records/tasks','records.requests':'/api/records/requests','records.projectGraphs':'/api/records/projects'};
export const recordWrites = ['records.changeCompletion','records.claimNumber','records.linkNode','records.submit','records.review','records.link','records.submitProjectStage','records.excludeProjectCheck','records.setProjectTaskType'];
recordWrites.push('records.associateEngineeringResult','records.completeWithEngineering');
export function isDuplicateNodeRequestRejection(error) {
 return error?.code==='VERSION_CONFLICT' &&
    error.message==='服务器 HTTP 409：该任务已有节点关联申请待负责人审核，请先处理现有申请';
}
const listPath = kind => '/api/records/' + (kind === 'project' ? 'projects' : 'tasks');
export const projectRecordFields = ['kind','referenceNumber','shortName','customerGroupName','internalGroupName','projectGroupName','owner','category','status','startDate','targetDate','note'];
export const taskRecordFields = ['projectId','type','subject','boardName','boardSource','wxNumber','owner','status','completedAt','targetDate','content','deliverable','note'];
export const taskCancellationFields = taskRecordFields;
const taskTransitionFrom=new Map([['已取消','待验收'],['待验收','已取消']]);
const pairedTaskTransition = p => p.kind==='task' && p.action==='update' &&
 taskTransitionFrom.has(p.payload?.status) && Object.keys(p.payload).length===1;
function pendingTaskEdit(rows,id){
 if(!Array.isArray(rows))fail('INVALID_SITE_DATA','官网未返回申请列表，不能核对当前任务是否有待审修改');
 return rows.some(r=>r?.kind==='task'&&r.status==='pending'&&['update','nodes','link'].includes(r.action)&&(r.target_id??r.targetId)===id);
}
export function taskTitle(payload, before) {
 if(typeof before?.title==='string' && payload.type===before.type && payload.subject===before.subject) return before.title;
 return payload.type+'_'+payload.subject;
}
export function matchesRecord(record, payload, task = false, before = null) {
 return Object.entries(payload).every(([key, value]) => {
  const observed = record?.[key];
  if(task && ['subject','title'].includes(key) && typeof value === 'string' && typeof observed === 'string') {
   if(key==='title' && typeof before?.title==='string' && before.type===payload.type && before.subject===payload.subject)
    return observed===before.title;
   const requested = value.trim(), actual = observed.trim();
   if(actual===requested) return true;
   // The MDY records service can normalize the separator in its generated task title.
   if(key!=='title' || typeof payload.type!=='string') return false;
   return requested===payload.type+'_'+payload.subject && actual===payload.type+'-'+payload.subject;
  }
  return equivalent(observed, value);
 });
}
export function isProjectStatusUpdate(params, before) {
 return params?.kind==='project' && params.action==='update' && params.direct!==true &&
  ((before?.status==='未启动' && params.payload?.status==='已启动') ||
   (['未启动','已启动','暂停'].includes(before?.status) && params.payload?.status==='已取消')) &&
  Object.entries(params.payload).every(([key,value])=>key==='status'||equivalent(before[key],value));
}
export const normalizeRecordPlanId = value => value === null ? '' : value;

async function verifyProductionLink(request,rows,current,plans,p){
 const reject=(code,message,diagnostic)=>{
  throw Object.assign(Error(message),{code,outcome:'not_executed',...(diagnostic?{diagnostic}:{})});
 };
 if(!p.production)reject('INVALID_SCHEMA','生产任务挂图需核对型号、数量和批次');
 const localTasks=rows.filter(task=>task.projectId===current.projectId&&(task.id===current.id||isProductionTask(task)));
 const task=matchProduction(localTasks,p.production,taskProductionEvidence);
 const listed=plans.find(row=>row.id===p.planId);
 const record=await request('/api/plans/'+encodeURIComponent(p.planId));
 if(record?.id!==p.planId||!record.current||record.revision!==listed?.revision)
  reject('VERSION_CONFLICT','目标计划图详情与列表版本不一致，请重新读取');
 const candidates=plans.map(row=>row===listed?{...row,current:record.current}:row);
 const plan=matchProduction(candidates.filter(row=>row.id===p.planId||Object.values(planProductionEvidence(row)).some(values=>values.size)),p.production,planProductionEvidence);
 if(task.status!=='matched'||task.id!==current.id||plan.status!=='matched'||plan.id!==p.planId)
  reject(task.status==='ambiguous'||plan.status==='ambiguous'?'TARGET_AMBIGUOUS':'VERSION_CONFLICT',
   '型号、数量或批次不足或冲突；仅列候选，不关联计划',{task,plan,automaticRetry:false});
 const projects=await request('/api/records/projects');
 if(!Array.isArray(projects))reject('INVALID_SITE_DATA','不能核对候选图的项目总图关系');
 if((current.planId&&current.planId!==p.planId)||projects.some(row=>row.planId===p.planId)||rows.some(row=>row.id!==current.id&&row.planId===p.planId))
  reject('VERSION_CONFLICT','任务已有其他自有图，或候选图已被用作项目总图或其他任务自有图；不自动关联',{task,plan,automaticRetry:false});
 return {task,plan,scope:'visible_tasks_and_listed_plans_with_target_detail'};
}

export async function runRecord(request, step, envelope,session) {
 if(['records.associateEngineeringResult','records.completeWithEngineering'].includes(step.op))return runEngineering(request,step,envelope,session);
 if(step.op==='records.changeCompletion')return changeCompletion(request,step,envelope,session);
 if(step.op==='records.setProjectTaskType')try{return await changeProjectTaskType(request,step,envelope,session);}
 catch(error){error.outcome??='not_executed';throw error;}
 if(['records.submitProjectStage','records.excludeProjectCheck'].includes(step.op))
  return runProjectTodo(request,step,envelope);

 const p=step.params, meta=await request('/api/records/meta');
 const review=step.op==='records.review', link=step.op==='records.link';
 const cancel=step.op==='records.submit' && pairedTaskTransition(p);
 if(step.op==='records.claimNumber'||step.op==='records.linkNode')return workspaceWrite(request,step,envelope,meta);
 if (link && meta.canAssociate!==true) fail('PERMISSION_DENIED');
 if (p.direct && meta.reviewer!==true) fail('PERMISSION_DENIED');
 if (envelope.execution?.backup) fail('UNSUPPORTED_BY_SITE','项目与任务申请暂不支持历史恢复');
 let current=null, linkTaskRows, linkedPlan, kind=p.kind, action=p.action, targetId=p.targetId||'';
 if(review){
  current=(await request('/api/records/requests')).find(r=>r.id===p.requestId);
  if(!current)fail(meta.reviewer?'TARGET_NOT_FOUND':'PERMISSION_DENIED');
  if(!(current.canReview??meta.reviewer))fail('PERMISSION_DENIED');
  assert(current.status==='pending','申请已经处理，请重新读取');
  kind=current.kind;action=current.action;targetId=current.targetId||'';
 }else if(link||action==='update'){
  const rows=await request(listPath(kind));
  current=rows.find(r=>r.id===targetId);
  if(!current)fail('TARGET_NOT_FOUND');
  if((cancel||link&&kind==='task')&&rows.filter(r=>r.id===targetId).length!==1)fail('TARGET_AMBIGUOUS');
  if(link&&kind==='task')linkTaskRows=rows;
 }
 if(current&&!equivalent(current,p.before))fail('VERSION_CONFLICT','记录已变化，请重新读取并预览');
 if(cancel && (current.status!==taskTransitionFrom.get(p.payload.status)||!meta.statuses?.includes(p.payload.status)))
  fail('VERSION_CONFLICT','任务当前状态不符合待验收与取消互转，或目标状态已不在官网可选范围。');
 let payload,taskForm,association,productionMatch;
 if(review&&['nodes','link'].includes(action))payload=current.payload;
 else if(!link){
  assert(p.payload,'需要项目或任务变更内容');
  assert(kind==='project'||kind==='task','未知记录类型');
  assert(cancel?current.subject:kind==='project'?p.payload.shortName:p.payload.subject,'记录类型与内容不匹配');
  const fields=kind==='project'?projectRecordFields:cancel?taskCancellationFields:taskRecordFields;
  const original=review?current.payload:current;
  payload={...Object.fromEntries(Object.entries(original||{}).filter(([key])=>fields.includes(key))),...p.payload};
  if(kind==='task'){
   assert(meta.types?.includes(payload.type),'任务类型已变化，请读取 records.meta');
   if(!cancel&&(!review||p.decision==='approve'))taskForm=validateTaskForm(payload,p.payload,original,action,meta);
   payload.title=taskTitle(payload,original);
   if(payload.status)assert(meta.statuses?.includes(payload.status),'任务状态无效');
   const projects=await request('/api/records/projects');
   assert(cancel?projects.filter(r=>r.id===payload.projectId).length===1:projects.some(r=>r.id===payload.projectId),'请选择现有项目');
  }
  assert(meta.users?.includes(payload.owner),'负责人不在当前人员列表');
  for(const field of ['startDate','targetDate','completedAt'])if(payload[field]!==undefined)assert(validDate(payload[field]),'日期无效');
  if(action==='create'&&!review){
   assert(!p.direct,'新建统一提交审核');
   if(kind==='project')assert(payload.targetDate===undefined,'新建时由审核流程确定计划完成日期');
   if(kind==='project'){
    const customer=payload.kind==='customer';
    const requiredGroups=customer?['customerGroupName','internalGroupName']:['projectGroupName'];
    for(const field of requiredGroups)assert(payload[field]?.trim(),'创建项目缺少群名 '+field);
    const options=await request(workspacePath('records.availableNumbers',{kind:customer?'SJ':'JH'}));
    assert(options.items?.some(row=>row.number===payload.referenceNumber),'编号未领取、已使用或类型不符，请重新读取可用编号');
   }
   if(kind==='task')assert(payload.status===undefined&&payload.completedAt===undefined,'新任务状态由审核流程确定');
  }
 }
 if(link&&p.production)assert(kind==='task'&&p.planId,'生产消歧仅适用于任务自有图的关联');
 if(link&&p.planId){
  const plans=await request('/api/plans');
  const matches=Array.isArray(plans)?plans.filter(r=>r.id===p.planId):[];
  assert(matches.length===1,'关联计划必须使用唯一稳定 ID');
  if(envelope.mode==='preview')linkedPlan=matches[0];
  if(kind==='task'&&(p.production||isProductionTask(current)))
   productionMatch=await verifyProductionLink(request,linkTaskRows,current,plans,p);
 }
 if(link&&kind==='task'){
  association=taskAssociation(current,Boolean(p.planId));
  if(association.status==='blocked')throw Object.assign(Error(association.reason),{code:'UNSUPPORTED_BY_SITE',outcome:'not_executed',
   diagnostic:{association,productionMatch:productionMatch??null,automaticRetry:false}});
 }
 const endpoint=review?'/api/records/requests/'+encodeURIComponent(p.requestId)+'/review':link?'/api/records/link':'/api/records/requests';
 const body=review?{decision:p.decision,payload,note:p.note||''}:link?{kind,targetId,planId:p.planId}:{kind,action,targetId,payload,direct:p.direct||false};
 if(review&&p.decision==='reject')assert(p.note?.trim(),'退回需要原因');
 const notice='记录接口未提供原子版本条件，执行前比较完整读取依据；提交期间并发修改仍由网站处理。';
 const previewPermission=()=>cancel?permission(p.direct?'direct':'review','records.tasks.visible / records.meta.reviewer',p.direct?
  '网站允许当前审核账号走任务编辑的保存流程；最终以网站回读为准。':
  '使用原账号提交普通修改申请；可能需要审核，最终状态由网站决定。'):
  review?recordReviewPermission(current):recordSubmissionPermission(meta,step.op,p.direct?'direct':'review');
 const transitionRequests=cancel?await request('/api/records/requests'):null;
 if(cancel&&pendingTaskEdit(transitionRequests,targetId))fail('VERSION_CONFLICT','该任务已有修改或关联待审，请先核对原申请及实际生效状态。');
 if(envelope.mode==='preview')return {data:{before:current,after:body,notice,...(productionMatch?{production:p.production,productionMatch}:{}),
  ...(link?{collateralImpact:recordLinkImpact(current,kind,p.planId,linkedPlan)}:{}),
  ...(association?{association}:{}),...(taskForm?{taskForm}:{}),permission:previewPermission(),
  expectedStatus:link?'linked-or-pending-if-accepted':review?p.decision==='reject'?'rejected':'approved':p.direct?'approved':'pending'},serverVerified:false};
 const previousRequests=review?[]:transitionRequests??await request('/api/records/requests');
 const taskCreate=!review&&kind==='task'&&action==='create'&&!p.direct;
 const previousTaskIds=new Set(taskCreate?(await request(listPath('task'))).map(task=>task.id):[]);
 let posted=false;
 try{
  const result=await request(endpoint,'POST',body);
  posted=true;
  let saved;
  if(link){
   saved=(await request(listPath(kind))).find(r=>r.id===targetId);
   const savedPlanId=normalizeRecordPlanId(saved?.planId);
   if(typeof savedPlanId!=='string')fail('SERVER_NOT_CONFIRMED');
   if(savedPlanId===p.planId&&result?.status!=='pending')
    return {data:{record:saved,notice,status:'linked'},serverVerified:true};

   const previousPlanId=normalizeRecordPlanId(current.planId);
   const previousIds=new Set(previousRequests.map(r=>r.id));
   const candidates=(await request('/api/records/requests')).filter(r=>
    r.id&&!previousIds.has(r.id)&&r.kind===kind&&r.action==='link'&&r.target_id===targetId&&
    normalizeRecordPlanId(r.payload?.planId)===p.planId&&
    typeof previousPlanId==='string'&&normalizeRecordPlanId(r.payload?.basePlanId)===previousPlanId);
   const receipt=candidates.find(r=>r.id===(result?.requestId??result?.id))??
    (candidates.length===1?candidates[0]:null);
   if(receipt?.status==='pending'&&savedPlanId===previousPlanId)
    return {data:{record:receipt,notice,status:'pending'},serverVerified:true};
   if(receipt?.status==='approved'&&savedPlanId===p.planId)
    return {data:{record:saved,notice,status:'linked'},serverVerified:true};
   fail('SERVER_NOT_CONFIRMED');
  }
  else {
   const requests=await request('/api/records/requests');
   const id=review?p.requestId:(result?.requestId??result?.id);
   saved=requests.find(r=>r.id===id);
   if(cancel){
    const receiptMatches=r=>Boolean(r?.id)&&!previousRequests.some(old=>old.id===r.id)&&r.kind===kind&&r.action===action&&
     (r.target_id??r.targetId)===targetId&&matchesRecord(r.payload,payload,true,current);
    if(!receiptMatches(saved))fail('SERVER_NOT_CONFIRMED');
    if(saved.status==='pending'&&!p.direct){
     const tasks=(await request(listPath(kind))).filter(row=>row.id===targetId);
     if(tasks.length!==1||tasks[0].status!==current.status||!equivalent(tasks[0].projectNodeLinks,current.projectNodeLinks))fail('SERVER_NOT_CONFIRMED');
     return {data:{record:saved,notice,status:'pending'},serverVerified:true};
    }
    if(saved.status!=='approved')fail('SERVER_NOT_CONFIRMED');
    const tasks=(await request(listPath(kind))).filter(row=>row.id===targetId);
    if(tasks.length!==1||!matchesRecord(tasks[0],payload,true,current)||
       (Array.isArray(current.projectNodeLinks)&&!equivalent(tasks[0].projectNodeLinks,current.projectNodeLinks)))fail('SERVER_NOT_CONFIRMED');
    return {data:{record:saved,task:tasks[0],notice,status:'approved'},serverVerified:true};
   }
   if(!saved&&!review){const added=requests.filter(r=>!previousRequests.some(old=>old.id===r.id)&&r.kind===kind&&r.action===action&&matchesRecord(r.payload,payload,kind==='task',!review && action==='update' && r.target_id===targetId ? current : null));if(added.length===1)saved=added[0];}
   if(taskCreate && saved?.status==='approved' && saved.kind==='task' && saved.action==='create' &&
      !previousRequests.some(old=>old.id===saved.id) && matchesRecord(saved.payload,payload,true)){
    const created=(await request(listPath('task'))).filter(task=>
     task.id&&!previousTaskIds.has(task.id)&&matchesRecord(task,payload,true));
    if(created.length===1)return {data:{record:saved,task:created[0],notice,status:'approved'},serverVerified:true};
   }
   if(!review&&kind==='task'&&action==='update'&&!p.direct&&saved?.status==='approved'&&
      saved.kind===kind&&saved.action===action&&(saved.target_id??saved.targetId)===targetId&&
      !previousRequests.some(old=>old.id===saved.id)&&matchesRecord(saved.payload,payload,true,current)){
    const task=(await request(listPath(kind))).find(row=>row.id===targetId);
    if(matchesRecord(task,payload,true,current))return {data:{record:saved,task,notice,status:'approved'},serverVerified:true};
   }
   if(!review && isProjectStatusUpdate(p,current) && saved?.status==='approved' &&
      saved.kind===kind && saved.action===action && (saved.target_id??saved.targetId)===targetId &&
      !previousRequests.some(old=>old.id===saved.id) && matchesRecord(saved.payload,payload)){
    const project=(await request(listPath(kind))).find(row=>row.id===targetId);
    if(matchesRecord(project,payload))return {data:{record:saved,notice,status:'approved'},serverVerified:true};
   }
   if(!saved||saved.status!==(review?(p.decision==='reject'?'rejected':'approved'):(p.direct?'approved':'pending')))fail('SERVER_NOT_CONFIRMED');
   if(!review&&(saved.kind!==kind||saved.action!==action))fail('SERVER_NOT_CONFIRMED');
   if(saved.status!=='rejected'&&!matchesRecord(saved.payload,payload,kind==='task',!review && action==='update' && saved.target_id===targetId ? current : null))fail('SERVER_NOT_CONFIRMED');
  }
  return {data:{record:saved,notice,status:saved.status||'linked'},serverVerified:true};
 }catch(error){
  if(cancel&&!posted&&error.code==='VERSION_CONFLICT'&&
     error.message==='服务器 HTTP 409：请通过完成审核处理此任务的验收状态或完成日期'){
   error.code='UNSUPPORTED_BY_SITE';
   error.message='官网拒绝普通取消，且当前完成审核流程没有取消操作。可用 records.taskCompletion 核对审核状态。';
   error.outcome='not_executed';
  }
  const explicitRejection=['PERMISSION_DENIED','VERSION_CONFLICT','TARGET_TRASHED'].includes(error.code);
  error.outcome??=!posted&&(explicitRejection||!cancel&&error.code==='INVALID_SITE_DATA')?'not_executed':'unconfirmed';
  throw error;
 }
}

async function runProjectTodo(request,step,envelope){
 const p=step.params, submit=step.op==='records.submitProjectStage';
 if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','项目阶段操作没有历史恢复接口');
 const lookup=async()=>{
  const result=submit?await projectStagePage(request,p.projectId):await request('/api/records/project-todos');
  const items=projectTodoItems(result);
  if(!items)fail('INVALID_SITE_DATA','待办接口未返回明细');
  return {result,matches:items.filter(row=>row.projectId===p.projectId&&
   (submit?row.step===p.stage:row.step==='quality'&&(row.issue??row.issueKey??row.key)===p.issue))};
 };
 const {result,matches}=await lookup(), before=matches[0];
 const diagnosis=submit?stageDiagnosis(result,p.projectId,p.stage):null;
 const refuse=(code,message)=>{throw Object.assign(Error(message),{code,outcome:'not_executed',...(diagnosis?{diagnostic:diagnosis}:{})});};
 if(matches.length!==1||!equivalent(before,p.before))refuse('VERSION_CONFLICT','待办状态已变化或目标不唯一');
 const version=Number(before.latest?.id??0);
 if(submit){
  if(version!==p.version)refuse('VERSION_CONFLICT','项目阶段版本已变化，请重新读取和预览');
  if(!diagnosis.availableActions.includes('submit'))refuse('PERMISSION_DENIED',diagnosis.reason);
 }else{
  if(before.canHandle!==true||before.excluded||!p.issue.startsWith('missing:'))
   fail('PERMISSION_DENIED','当前质量待办不可排除');
  assert(p.reason.trim(),'排除必须填写原因');
 }
 const body=submit?{projectId:p.projectId,step:p.stage,action:'submit',version,reason:''}:
  {projectId:p.projectId,issue:p.issue,reason:p.reason.trim()};
 if(envelope.mode==='preview')return {data:{before,after:body,permission:todoPermission(before,step.op,p.issue),...(diagnosis?{diagnosis}:{})},serverVerified:false};
 let posted=false;
 try{
  await request(submit?'/api/records/project-todos':'/api/records/project-checks','POST',body);
  posted=true;
  const {matches:rows}=await lookup(), after=rows[0];
  const verified=rows.length===1&&(submit?Number(after.latest?.id)>version&&after.latest.status==='approved':after.excluded===body.reason);
  if(!verified)fail('SERVER_NOT_CONFIRMED','项目待办写入后未读到对应回执');
  return {data:{record:after},serverVerified:true};
 }catch(error){
  error.outcome??=!posted&&['PERMISSION_DENIED','VERSION_CONFLICT','INVALID_SITE_DATA'].includes(error.code)?'not_executed':'unconfirmed';
  throw error;
 }
}

async function workspaceWrite(request,step,envelope,meta) {
 const p=step.params;
 if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','该工作台操作没有历史恢复接口');
 const claim=step.op==='records.claimNumber';
 let endpoint,body,removed,collateralImpact;
 if(claim){
   assert(p.title.trim(),'领取编号需要标题');
   endpoint='/api/number-claims';
   body={kind:p.kind,title:p.title.trim(),operation:await operationId(envelope.requestId,step.id)};
 }else{
   const taskRows=(await request('/api/records/tasks')).filter(row=>row.id===p.taskId);
   if(p.removeNodeIds&&taskRows.length!==1)fail(taskRows.length?'TARGET_AMBIGUOUS':'TARGET_NOT_FOUND');
   const task=taskRows[0];
   if(!task || !equivalent(task,p.before))fail('VERSION_CONFLICT');
   if(!(task.canSelectNodes??meta.canAssociate))fail('PERMISSION_DENIED');
   assert(!['已完成','已取消'].includes(task.status),'已结束的任务不可设置节点');
   const graph=await request(workspacePath('records.projectNodes',{projectId:task.projectId}));
   assert(graph.planId===p.planId,'项目关联计划已变化');
   assert([p.nodeId,p.nodeLinks,p.removeNodeIds].filter(v=>v!==undefined).length===1,'请选择 nodeId、nodeLinks 或 removeNodeIds 中的一项');
   let nodeLinks=p.nodeLinks??(p.nodeId?[{nodeId:p.nodeId,isKey:false}]:[]);
   if(p.removeNodeIds){
     if(task.canSelectNodes!==true||typeof task.nodeSelectionNeedsReview!=='boolean')fail('PERMISSION_DENIED','官网未核实此任务的节点关联权限或提交方式');
     if(pendingTaskEdit(await request('/api/records/requests'),task.id))fail('VERSION_CONFLICT','任务仍有修改或关联待审，请先回读原申请');
     assert(Array.isArray(task.projectNodeLinks)&&task.projectNodeLinks.every(n=>['string','number'].includes(typeof(n?.id??n?.nodeId))&&typeof n.isKey==='boolean'),'网站未返回完整关联和关键节点标记');
     const existing=task.projectNodeLinks.map(n=>({nodeId:String(n.id??n.nodeId),isKey:n.isKey}));
     assert(new Set(existing.map(n=>n.nodeId)).size===existing.length&&p.removeNodeIds.every(id=>existing.some(n=>n.nodeId===id)),'指定节点并未全部关联到此任务，请重新读取');
     const selected=new Set(p.removeNodeIds);removed=existing.filter(n=>selected.has(n.nodeId));nodeLinks=existing.filter(n=>!selected.has(n.nodeId));
   }
   assert(new Set(nodeLinks.map(n=>n.nodeId)).size===nodeLinks.length&&nodeLinks.every(n=>graph.nodes.some(g=>String(g.id)===n.nodeId)),'节点重复或不属于该项目计划');
   endpoint='/api/records/tasks/'+encodeURIComponent(task.id)+'/project-node';
   body={nodeLinks};
   if(envelope.mode==='preview')collateralImpact=nodeLinkImpact(task,graph,nodeLinks);
 }
 if(envelope.mode==='preview')return {data:{before:p.before||null,after:body,taskId:p.taskId,planId:p.planId,...(removed?{removed,retained:body.nodeLinks,notice:'只取消任务与指定节点的关联，不删除任何计划图节点。'}:{}),...(claim?{}:{collateralImpact,permission:nodePermission(p.before),expectedStatus:p.before.nodeSelectionNeedsReview===true?'待审核':p.before.nodeSelectionNeedsReview===false?'已保存':'待网站确认',reviewer:p.before.nodeSelectionNeedsReview?p.before.owner:null})},serverVerified:false};
 let accepted=false;
 try{
   const result=await request(endpoint,'POST',body);
   accepted=true;
   if(claim){
     if(!result?.number || result.title!==body.title)fail('SERVER_NOT_CONFIRMED');
   }else{
     const rows=(await request('/api/records/tasks')).filter(row=>row.id===p.taskId),saved=rows[0];
     if(removed&&rows.length!==1)fail('SERVER_NOT_CONFIRMED');
     if(!saved)fail('SERVER_NOT_CONFIRMED');
     const normalized=links=>links.map(n=>[String(n.id??n.nodeId),!!n.isKey]).sort(([a],[b])=>a.localeCompare(b));
     if(result?.status==='pending'){
       const applications=await request('/api/records/requests');
       const candidates=applications.filter(r=>r.status==='pending'&&r.action==='nodes'&&(r.target_id??r.targetId)===p.taskId&&Array.isArray(r.payload?.nodeDetails)&&equivalent(normalized(r.payload.nodeDetails),normalized(body.nodeLinks))&&(!result.id||r.id===result.id));
       if(candidates.length!==1||!equivalent(saved.projectNodeLinks,p.before.projectNodeLinks))fail('SERVER_NOT_CONFIRMED');
       return {data:{status:'pending',requestId:candidates[0].id,reviewer:result.reviewer},serverVerified:true};
     }
     if(!Array.isArray(saved.projectNodeLinks)||!equivalent(normalized(saved.projectNodeLinks),normalized(body.nodeLinks)))fail('SERVER_NOT_CONFIRMED');
     if(removed){
       if(saved.status!==p.before.status||saved.projectId!==p.before.projectId)fail('SERVER_NOT_CONFIRMED');
       const graph=await request(workspacePath('records.projectNodes',{projectId:saved.projectId}));
       if(graph.planId!==p.planId||!Array.isArray(graph.nodes)||[...removed,...body.nodeLinks].some(n=>!graph.nodes.some(g=>String(g.id)===n.nodeId)))fail('SERVER_NOT_CONFIRMED');
       return {data:{status:'saved',record:saved,removed,retained:body.nodeLinks},serverVerified:true};
     }
   }
   return {data:result,serverVerified:true};
 }catch(error){
   error.outcome??=!claim&&!accepted&&isDuplicateNodeRequestRejection(error)?'not_executed':'unconfirmed';
   throw error;
 }
}
