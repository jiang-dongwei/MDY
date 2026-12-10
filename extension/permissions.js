import {projectTodoItems,stageDiagnosis} from './record-diagnostics.js';

const scopes={
 'records.linkNode':'task','records.submitProjectStage':'project','records.excludeProjectCheck':'project',
 'records.review':'request','task.assign':'plan_edge','task.updateStatus':'plan_edge'
};
const actions=[...Object.keys(scopes),'records.submit','records.link'];
export const permissionSchema={type:'object',additionalProperties:false,required:['action','id'],properties:{
 action:{enum:actions},id:{type:'string',minLength:1},kind:{enum:['project','task']},
 stage:{enum:['tasks','keys','plan']},issue:{type:'string',minLength:1},
 fromNodeId:{type:'string',minLength:1},toNodeId:{type:'string',minLength:1},submission:{enum:['direct','review']}
}};
export const permission=(decision,basis,reason)=>({decision,basis,reason,writeAttempted:false});
const unknown=(basis,reason='网站未为此目标返回该操作的明确权限；请按具体变更预览，最终以服务器为准。')=>permission('unknown',basis,reason);
const denied=(basis,reason)=>permission('denied',basis,reason);
const direct=(basis,reason)=>permission('direct',basis,reason);
const review=(basis,reason)=>permission('review',basis,reason);
const one=(rows,predicate)=>{const found=Array.isArray(rows)?rows.filter(predicate):[];return found.length===1?found[0]:null;};
export function nodePermission(task){
 const basis='records.tasks.canSelectNodes / nodeSelectionNeedsReview';
 if(['已完成','已取消'].includes(task.status))return denied(basis,'已结束任务不能设置节点');
 if(task.canSelectNodes===false)return denied(basis,'此账号不能设置此任务的节点');
 if(task.canSelectNodes!==true)return unknown(basis);
 if(task.nodeSelectionNeedsReview===true)return review(basis,'网站要求负责人审核节点关联');
 if(task.nodeSelectionNeedsReview===false)return direct(basis,'网站标记此任务节点关联可直接保存');
 return unknown(basis);
}
export function todoPermission(row,action,issue){
 if(action==='records.submitProjectStage'){
  const basis='records.projectTodos.canSubmit';
  if(row.latest?.status==='approved'||row.qualityBlocked||row.blocker)return denied(basis,'阶段已通过或存在待处理的阻塞项');
  if(row.canSubmit===false)return denied(basis,'当前账号不可提交此项目阶段');
  return row.canSubmit===true?direct(basis,'网站允许提交此阶段；当前接口通过后可回读'):unknown(basis);
 }
 const basis='records.projectTodos.canHandle';
 if(row.excluded||!issue?.startsWith('missing:')||row.canHandle===false)return denied(basis,'此项质量待办不可排除');
 return row.canHandle===true?direct(basis,'网站允许处理此质量待办'):unknown(basis);
}
export function edgePermission(row,action){
 const field=action==='task.assign'?'canAssign':'canComplete',basis='task.list.'+field;
 return row[field]===true?direct(basis,'网站允许对该工作任务执行此操作'):
  row[field]===false?denied(basis,'当前账号没有此工作任务的操作权限'):unknown(basis);
}
export function recordReviewPermission(row){
 const basis='records.requests.canReview';
 if(row.status!=='pending')return denied(basis,'该申请已处理');
 return row.canReview===true?permission('allowed',basis,'网站允许审核该申请；这不是普通直存'):
  row.canReview===false?denied(basis,'此账号不可审核该申请'):unknown(basis);
}
export function recordSubmissionPermission(meta,action,submission){
 if(action==='records.link')return meta.canAssociate===false?denied('records.meta.canAssociate','此账号没有关联计划权限'):unknown('records.meta.canAssociate');
 if(submission==='direct'&&meta.reviewer===false)return denied('records.meta.reviewer','网站未授予此账号直存资格');
 return unknown('records.meta.reviewer','网站未返回此记录的精确提交权限，不能由角色推断；普通申请可能需要审核。');
}
export async function readPermission(request,session,p){
 const scope=scopes[p.action]??p.kind;
 const output={actor:session.actor,username:session.username??null,target:{kind:scope,id:p.id,
  ...(p.stage?{stage:p.stage}:{}),...(p.issue?{issue:p.issue}:{}),...(p.fromNodeId?{fromNodeId:p.fromNodeId}:{}),...(p.toNodeId?{toNodeId:p.toNodeId}:{})},action:p.action};
 const unavailable=()=>({...output,...unknown('site.visibility','目标不可见、不存在或无法唯一核实；不推断权限。')});
 let value;
 if(p.action==='records.linkNode'){
  const task=one(await request('/api/records/tasks'),row=>row.id===p.id);
  if(!task)return unavailable();
  output.target.projectId=task.projectId;value=nodePermission(task);
 }else if(p.action==='records.submitProjectStage'||p.action==='records.excludeProjectCheck'){
  if(p.action==='records.submitProjectStage'?!p.stage:!p.issue)return {...output,...unknown('target','请指定具体项目阶段或质量待办编号。')};
  const page=await request('/api/records/project-todos');
  const row=one(projectTodoItems(page),r=>r.projectId===p.id&&(p.action==='records.submitProjectStage'?r.step===p.stage:r.step==='quality'&&(r.issue??r.issueKey??r.key)===p.issue));
  if(!row)return unavailable();
  value=todoPermission(row,p.action,p.issue);
  if(p.action==='records.submitProjectStage'){
   const {before,...diagnosis}=stageDiagnosis(page,p.id,p.stage);
   if(value.decision==='direct'&&!diagnosis.availableActions.includes('submit'))value=unknown(value.basis,diagnosis.reason);
   output.diagnosis=diagnosis;
  }
 }else if(p.action==='records.review'){
  const row=one(await request('/api/records/requests'),r=>r.id===p.id);
  if(!row)return unavailable();
  value=recordReviewPermission(row);
 }else if(scope==='plan_edge'){
  if(!p.fromNodeId||!p.toNodeId)return {...output,...unknown('target','请指定完整连线端点。')};
  const row=one(await request('/api/work-tasks'),r=>r.planId===p.id&&r.from===p.fromNodeId&&r.to===p.toNodeId);
  if(!row)return unavailable();
  value=edgePermission(row,p.action);
 }else{
  if(!['project','task'].includes(scope))return {...output,...unknown('target','请选择项目或任务。')};
  const row=one(await request('/api/records/'+(scope==='project'?'projects':'tasks')),r=>r.id===p.id);
  if(!row)return unavailable();
  value=recordSubmissionPermission(await request('/api/records/meta'),p.action,p.submission);
 }
 return {...output,...value};
}