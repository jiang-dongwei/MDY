const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&
  new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value?value:null;
const text=value=>typeof value==='string'&&value.trim()?value:null;
const bool=value=>typeof value==='boolean'?value:null;
const cnDate=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const fail=(code,message)=>{throw Object.assign(Error(message),{code});};

export function taskDeadline(task,today=cnDate()){
 const plannedDate=date(task.plannedDate),status=text(task.status);
 return {kind:'record_task',effectiveDate:plannedDate,dateSource:text(task.plannedDateSource),
  originalTargetDate:date(task.targetDate),actualCompletionDate:date(task.completedAt),status,
  overdue:['已完成','已取消'].includes(status)?false:plannedDate&&status?plannedDate<today:null,asOf:today,
  taskPlanDate:date(task.taskPlanDate),projectNodeDate:date(task.projectNodeDate),
  linkedCompletionNode:{id:task.projectNodeId??null,name:text(task.projectNodeName),planId:text(task.projectPlanId)},
  nodeLinks:Array.isArray(task.projectNodeLinks)?task.projectNodeLinks:null};
}

export function edgeDeadline(item,today=cnDate()){
 const dueDate=date(item.dueDate),actualCompletionDate=date(item.completedAt);
 const unfinished=typeof item.completedAt==='string'&&!item.completedAt;
 return {kind:'plan_edge',effectiveDate:dueDate,dateSource:dueDate?'work-tasks.dueDate':null,
  actualCompletionDate,status:text(item.status)??(actualCompletionDate?'已完成':unfinished?'未完成':null),
  overdue:actualCompletionDate?false:dueDate&&unfinished?dueDate<today:null,asOf:today};
}

export const projectTodoItems=data=>Array.isArray(data?.items)?data.items:Array.isArray(data?.rows)?data.rows:null;

// The project submission tab, rather than the global todo/quality grid, supplies
// the prerequisites and quality reasons presented alongside the three stages.
export async function projectStagePage(request,projectId){
 const project=await request('/api/records/projects?id='+encodeURIComponent(projectId));
 if(project?.id!==projectId||!text(project.number))fail('TARGET_NOT_FOUND','未找到该 ID 对应的可见项目与项目管理编号');
 const query=new URLSearchParams({projectNumber:project.number,confirmations:'1',page:'1'});
 const page=await request('/api/records/project-todos?'+query);
 if(!projectTodoItems(page))fail('INVALID_SITE_DATA','站点没有返回项目阶段提交明细');
 return page;
}

export function stageDiagnosis(page,projectId,stage){
 const rows=projectTodoItems(page)??[], matches=rows.filter(row=>row?.projectId===projectId&&row.step===stage);
 const base={projectId,stage,approver:bool(page?.approver),writeAttempted:false};
 if(matches.length!==1)return {...base,status:'unknown',reason:'站点未返回唯一的该项目阶段明细，无法确定提交条件。',availableActions:[]};
 const row=matches[0],latestStatus=text(row.latest?.status);
 // This is the shared quality panel rendered on the official submission page;
 // never borrow reasons from another project or treat an independent Codex row as a prerequisite.
 const reasons=row.qualityReasons??(rows[0]?.projectId===projectId?rows[0].qualityReasons:null);
 const qualityReasons=Array.isArray(reasons)?reasons.map(r=>({label:text(r?.label),evidence:text(r?.evidence)}))
  .filter(r=>r.label||r.evidence):null;
 const blocker=row.blocker||null;
 const id=row.latest?.id;
 const version=row.latest==null?0:typeof id==='number'||typeof id==='string'&&/^[1-9]\d*$/.test(id)?Number(id):NaN;
 const canSubmit=row.canSubmit===true&&!row.qualityBlocked&&!blocker&&latestStatus!=='approved'&&Number.isSafeInteger(version)&&version>=0;
 const status=latestStatus==='approved'?'approved':row.qualityBlocked||blocker?'blocked':canSubmit?'ready':'unknown';
 const reason={approved:'本站点记录显示本阶段已经通过。',ready:'站点返回可提交，本次仅核对条件。',
  blocked:blocker||qualityReasons?.length?'站点返回了阶段阻塞信息，见下列明细。':'站点标记有质量阻塞，但未返回确切原因。',
  unknown:'站点未返回足以确认可提交或具体阻塞原因的信息。'}[status];
 const availableActions=[...(canSubmit?['submit']:[]),...(page?.approver===true&&latestStatus==='approved'&&Number.isSafeInteger(version)&&version>0?['reject']:[])];
 return {...base,status,reason,canSubmit:bool(row.canSubmit),qualityBlocked:bool(row.qualityBlocked),blocker,qualityReasons,
  serverStatus:text(row.display?.[5]),serverDetail:text(row.display?.[6]),latestStatus,version:Number.isSafeInteger(version)&&version>=0?version:null,
  availableActions,before:row};
}

export function taskAssociation(task,adding=true){
 const projectId=text(task.projectId);
 return adding&&projectId?{status:'blocked',projectId,basis:'observed_site_restriction',
  reason:'当前站点不允许给项目下任务新挂独立计划图。请核对项目总图并用 records.linkNode 关联其节点；历史任务图可继续只读查看。'}:
  {status:'unverified',projectId,basis:'no_target_association_permission',reason:'可见和身份匹配不代表具备关联权限；须以网站受理和回读为准。'};
}