import {workspaceReads,workspacePath} from './workspace.js';
import {assert,fail,equivalent,validDate,operationId} from './core.js';
import {nodePermission,todoPermission,permission,recordReviewPermission,recordSubmissionPermission} from './permissions.js';
import {changeProjectTaskType} from './project-task-types.js';

export const recordReads = {...workspaceReads,'records.meta':'/api/records/meta','records.projects':'/api/records/projects','records.tasks':'/api/records/tasks','records.requests':'/api/records/requests'};
export const recordWrites = ['records.claimNumber','records.linkNode','records.submit','records.review','records.link','records.submitProjectStage','records.excludeProjectCheck','records.setProjectTaskType'];
export function isDuplicateNodeRequestRejection(error) {
 return error?.code==='VERSION_CONFLICT' &&
    error.message==='服务器 HTTP 409：该任务已有节点关联申请待负责人审核，请先处理现有申请';
}
const listPath = kind => '/api/records/' + (kind === 'project' ? 'projects' : 'tasks');
export const projectRecordFields = ['kind','referenceNumber','shortName','customerGroupName','internalGroupName','projectGroupName','owner','category','status','startDate','targetDate','note'];
export const taskRecordFields = ['projectId','type','subject','boardName','owner','status','completedAt','targetDate','content','deliverable','note'];
export const taskCancellationFields = [...taskRecordFields,'boardSource','wxNumber'];
const waitingTaskCancellation = p => p.kind==='task' && p.action==='update' &&
 p.payload?.status==='已取消' && Object.keys(p.payload).length===1;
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

export async function runRecord(request, step, envelope,session) {
 if(step.op==='records.setProjectTaskType')try{return await changeProjectTaskType(request,step,envelope,session);}
 catch(error){error.outcome??='not_executed';throw error;}
 if(['records.submitProjectStage','records.excludeProjectCheck'].includes(step.op))
  return runProjectTodo(request,step,envelope);

 const p=step.params, meta=await request('/api/records/meta');
 const review=step.op==='records.review', link=step.op==='records.link';
 const cancel=step.op==='records.submit' && waitingTaskCancellation(p);
 if(step.op==='records.claimNumber'||step.op==='records.linkNode')return workspaceWrite(request,step,envelope,meta);
 if (link && meta.canAssociate!==true) fail('PERMISSION_DENIED');
 if (p.direct && meta.reviewer!==true) fail('PERMISSION_DENIED');
 if (envelope.execution?.backup) fail('UNSUPPORTED_BY_SITE','项目与任务申请暂不支持历史恢复');
 let current=null, kind=p.kind, action=p.action, targetId=p.targetId||'';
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
  if(cancel&&rows.filter(r=>r.id===targetId).length!==1)fail('TARGET_AMBIGUOUS');
 }
 if(current&&!equivalent(current,p.before))fail('VERSION_CONFLICT','记录已变化，请重新读取并预览');
 if(cancel && (current.status!=='待验收'||!meta.statuses?.includes('已取消')))
  fail('VERSION_CONFLICT','只可从待验收状态预览此取消操作，且已取消须在网站的可选状态中。');
 let payload;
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
 if(link&&p.planId){const plans=await request('/api/plans');assert(plans.some(r=>r.id===p.planId),'关联计划必须使用稳定 ID');}
 const endpoint=review?'/api/records/requests/'+encodeURIComponent(p.requestId)+'/review':link?'/api/records/link':'/api/records/requests';
 const body=review?{decision:p.decision,payload,note:p.note||''}:link?{kind,targetId,planId:p.planId}:{kind,action,targetId,payload,direct:p.direct||false};
 if(review&&p.decision==='reject')assert(p.note?.trim(),'退回需要原因');
 const notice='记录接口未提供原子版本条件，执行前比较完整读取依据；提交期间并发修改仍由网站处理。';
 const previewPermission=()=>cancel?permission(p.direct?'direct':'review','records.tasks.visible / records.meta.reviewer',p.direct?
  '网站允许当前审核账号走任务编辑的保存流程；最终以网站回读为准。':
  '使用原账号提交普通修改申请；可能需要审核，最终状态由网站决定。'):
  review?recordReviewPermission(current):recordSubmissionPermission(meta,step.op,p.direct?'direct':'review');
 if(envelope.mode==='preview')return {data:{before:current,after:body,notice,permission:previewPermission(),expectedStatus:link?(meta.reviewer?'linked':'linked-or-pending'):review?p.decision==='reject'?'rejected':'approved':p.direct?'approved':'pending'},serverVerified:false};
 const previousRequests=review?[]:await request('/api/records/requests');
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
    if(saved.status==='pending'&&!p.direct)return {data:{record:saved,notice,status:'pending'},serverVerified:true};
    if(saved.status!=='approved')fail('SERVER_NOT_CONFIRMED');
    const tasks=(await request(listPath(kind))).filter(row=>row.id===targetId);
    if(tasks.length!==1||!matchesRecord(tasks[0],payload,true,current))fail('SERVER_NOT_CONFIRMED');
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
  const explicitRejection=['PERMISSION_DENIED','VERSION_CONFLICT'].includes(error.code);
  error.outcome??=(!cancel&&(explicitRejection||error.code==='INVALID_SITE_DATA'))||(!posted&&explicitRejection)?'not_executed':'unconfirmed';
  throw error;
 }
}

async function runProjectTodo(request,step,envelope){
 const p=step.params, submit=step.op==='records.submitProjectStage';
 if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','项目阶段操作没有历史恢复接口');
 const lookup=async()=>{
  const result=await request('/api/records/project-todos');
  if(!Array.isArray(result?.rows))fail('INVALID_SITE_DATA','待办接口未返回明细');
  return result.rows.filter(row=>row.projectId===p.projectId&&
   (submit?row.step===p.stage:row.step==='quality'&&(row.issue??row.issueKey??row.key)===p.issue));
};
 const matches=await lookup(), before=matches[0];
 if(matches.length!==1||!equivalent(before,p.before))fail('VERSION_CONFLICT','待办状态已变化或目标不唯一');
 const version=Number(before.latest?.id??0);
 if(submit){
  if(before.canSubmit!==true||before.qualityBlocked||before.blocker||before.latest?.status==='approved'||version!==p.version)
   fail('PERMISSION_DENIED','当前项目阶段的提交条件或版本不匹配');
 }else{
  if(before.canHandle!==true||before.excluded||!p.issue.startsWith('missing:'))
   fail('PERMISSION_DENIED','当前质量待办不可排除');
  assert(p.reason.trim(),'排除必须填写原因');
 }
 const body=submit?{projectId:p.projectId,step:p.stage,action:'submit',version,reason:''}:
  {projectId:p.projectId,issue:p.issue,reason:p.reason.trim()};
 if(envelope.mode==='preview')return {data:{before,after:body,permission:todoPermission(before,step.op,p.issue)},serverVerified:false};
 try{
  await request(submit?'/api/records/project-todos':'/api/records/project-checks','POST',body);
  const rows=await lookup(), after=rows[0];
  const verified=rows.length===1&&(submit?Number(after.latest?.id)>version&&after.latest.status==='approved':after.excluded===body.reason);
  if(!verified)fail('SERVER_NOT_CONFIRMED','项目待办写入后未读到对应回执');
  return {data:{record:after},serverVerified:true};
 }catch(error){
  error.outcome??=['PERMISSION_DENIED','VERSION_CONFLICT','INVALID_SITE_DATA'].includes(error.code)?'not_executed':'unconfirmed';
  throw error;
 }
}

async function workspaceWrite(request,step,envelope,meta) {
 const p=step.params;
 if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','该工作台操作没有历史恢复接口');
 const claim=step.op==='records.claimNumber';
 let endpoint,body;
 if(claim){
   assert(p.title.trim(),'领取编号需要标题');
   endpoint='/api/number-claims';
   body={kind:p.kind,title:p.title.trim(),operation:await operationId(envelope.requestId,step.id)};
 }else{
   const task=(await request('/api/records/tasks')).find(row=>row.id===p.taskId);
   if(!task || !equivalent(task,p.before))fail('VERSION_CONFLICT');
   if(!(task.canSelectNodes??meta.canAssociate))fail('PERMISSION_DENIED');
   assert(!['已完成','已取消'].includes(task.status),'已结束的任务不可设置节点');
   const graph=await request(workspacePath('records.projectNodes',{projectId:task.projectId}));
   assert(graph.planId===p.planId,'项目关联计划已变化');
   assert((p.nodeId!==undefined)!==(p.nodeLinks!==undefined),'选择 nodeId 或 nodeLinks');
   const nodeLinks=p.nodeLinks??(p.nodeId?[{nodeId:p.nodeId,isKey:false}]:[]);
   assert(new Set(nodeLinks.map(n=>n.nodeId)).size===nodeLinks.length&&nodeLinks.every(n=>graph.nodes.some(g=>String(g.id)===n.nodeId)),'节点重复或不属于该项目计划');
   endpoint='/api/records/tasks/'+encodeURIComponent(task.id)+'/project-node';
   body={nodeLinks};
 }
 if(envelope.mode==='preview')return {data:{before:p.before||null,after:body,taskId:p.taskId,planId:p.planId,...(claim?{}:{permission:nodePermission(p.before),expectedStatus:p.before.nodeSelectionNeedsReview===true?'待审核':p.before.nodeSelectionNeedsReview===false?'已保存':'待网站确认',reviewer:p.before.nodeSelectionNeedsReview?p.before.owner:null})},serverVerified:false};
 let accepted=false;
 try{
   const result=await request(endpoint,'POST',body);
   accepted=true;
   if(claim){
     if(!result?.number || result.title!==body.title)fail('SERVER_NOT_CONFIRMED');
   }else{
     const saved=(await request('/api/records/tasks')).find(row=>row.id===p.taskId);
     if(!saved)fail('SERVER_NOT_CONFIRMED');
     const normalized=links=>links.map(n=>[String(n.id??n.nodeId),!!n.isKey]).sort(([a],[b])=>a.localeCompare(b));
     if(result?.status==='pending'){
       const applications=await request('/api/records/requests');
       const candidates=applications.filter(r=>r.status==='pending'&&r.action==='nodes'&&(r.target_id??r.targetId)===p.taskId&&Array.isArray(r.payload?.nodeDetails)&&equivalent(normalized(r.payload.nodeDetails),normalized(body.nodeLinks))&&(!result.id||r.id===result.id));
       if(candidates.length!==1||!equivalent(saved.projectNodeLinks,p.before.projectNodeLinks))fail('SERVER_NOT_CONFIRMED');
       return {data:{status:'pending',requestId:candidates[0].id,reviewer:result.reviewer},serverVerified:true};
     }
     if(!Array.isArray(saved.projectNodeLinks)||!equivalent(normalized(saved.projectNodeLinks),normalized(body.nodeLinks)))fail('SERVER_NOT_CONFIRMED');
   }
   return {data:result,serverVerified:true};
 }catch(error){
   error.outcome??=!claim&&!accepted&&isDuplicateNodeRequestRejection(error)?'not_executed':'unconfirmed';
   throw error;
 }
}
