import {edgeDeadline,taskAssociation,taskDeadline} from './record-diagnostics.js';

// All identifiers below are server identifiers. Titles and business numbers can repeat.
export function planAccess(session,record,listed) {
  const owner=record.current.planOwner===session.actor;
  const admin=session.role==='admin';
  const collaborator=(record.collaborators||[]).includes(session.actor);
  const assistant=listed?.assistantEditable===true;
  const enabled=Boolean(session.actor)&&!session.mustChangePassword;
  return {owner,admin,assistant,collaborator,canManage:enabled&&(admin||owner),
    canEdit:enabled&&(admin||owner||assistant||collaborator),canReview:enabled&&admin};
}

export function branchMap(current) {
  const nodes=new Map(current.nodes.map(n=>[n.id,{id:n.id,name:n.name,owner:n.owner||'',
    incoming:[],outgoing:[],unfinishedIncoming:[]}]));
  const edges=current.edges.map(e=>{
    const from=nodes.get(e.from),to=nodes.get(e.to);
    if(!from||!to)throw Error('计划连线指向不存在的节点，请核对网站版本');
    from.outgoing.push(e.to);
    to.incoming.push(e.from);
    if(!e.completedAt)to.unfinishedIncoming.push(e.from);
    return {from:e.from,to:e.to,dashed:!!e.dashed,estimate:e.upper,executor:e.executor||'',
      completedAt:e.completedAt||''};
  });
  const rows=[...nodes.values()];
  return {nodes:rows,edges,starts:rows.filter(n=>!n.incoming.length).map(n=>n.id),
    ends:rows.filter(n=>!n.outgoing.length).map(n=>n.id),
    forks:rows.filter(n=>n.outgoing.length>1).map(n=>n.id),
    joins:rows.filter(n=>n.incoming.length>1).map(n=>n.id)};
}

const linkId=value=>typeof value==='string'&&value.trim()?value:null;

export const productionIdentitySchema={type:'object',additionalProperties:false,required:['model','quantity','batch'],properties:{
  model:{type:'string',minLength:1},quantity:{type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER},batch:{type:'string',minLength:1}
}};

// Only accept explicitly labelled values in fields the site already returns. Do not
// interpret a bare number, a model suffix, or a date as a quantity or a batch.
const labels={'型号':'model','SKU':'model','MODEL':'model','数量':'quantity','QTY':'quantity','QUANTITY':'quantity',
  '批次':'batch','批号':'batch','LOT':'batch','BATCH':'batch'};
const identityKeys=['model','quantity','batch'];
function canonical(key,value){
  if(key!=='quantity')return typeof value==='string'?value.trim()||null:null;
  const quantity=typeof value==='string'&&/^[1-9][0-9]*$/.test(value.trim())?Number(value):value;
  return Number.isSafeInteger(quantity)&&quantity>0?quantity:null;
}
function productionEvidence(structured,...text){
  const values=Object.fromEntries(identityKeys.map(key=>[key,new Set()]));
  for(const source of structured)if(source&&typeof source==='object'){
    for(const [key,aliases] of Object.entries({model:['model','sku'],quantity:['quantity','qty'],batch:['batch','lot']}))
      for(const field of aliases)if(Object.hasOwn(source,field))values[key].add(canonical(key,source[field]));
  }
  for(const field of text)if(typeof field==='string'){
    for(const segment of field.split(/[;,，；|\r\n]+/)){
      const match=segment.trim().match(/^(型号|数量|批次|批号|SKU|MODEL|QTY|QUANTITY|LOT|BATCH)\s*[:：](.*)$/iu);
      if(match){const key=labels[match[1].toUpperCase()];values[key].add(canonical(key,match[2]));}
    }
  }
  return values;
}

export function taskProductionEvidence(task){
  const prefix=typeof task.type==='string'&&[task.type+'_',task.type+'-'].find(value=>task.title?.startsWith?.(value));
  return productionEvidence([task.production,task.metadata?.production],task.subject,prefix?task.title.slice(prefix.length):task.title,task.note);
}
export function planProductionEvidence(plan){
  const current=plan.current,first=current?.nodes?.[0];
  return productionEvidence([plan.production,plan.metadata?.production,current?.production,current?.metadata?.production,first?.production,first?.metadata?.production],
    plan.title,plan.note,current?.title,current?.note,first?.name,first?.content);
}
export const isProductionTask=task=>/生产/u.test(task.type??'')||Object.values(taskProductionEvidence(task)).some(values=>values.size);

export function matchProduction(rows,selector,evidence){
  const wanted=Object.fromEntries(identityKeys.map(key=>[key,canonical(key,selector[key])]));
  const exact=[],uncertain=[];
  if(identityKeys.some(key=>wanted[key]===null))return {status:'insufficient',candidateIds:[]};
  for(const row of rows){
    const parts=evidence(row);
    // Exclude different quantities/batches, but conflicting or incomplete evidence
    // cannot rule out another matching candidate.
    if(identityKeys.some(key=>parts[key].size===1&&!parts[key].has(null)&&!parts[key].has(wanted[key])))continue;
    const complete=identityKeys.every(key=>parts[key].size===1&&parts[key].has(wanted[key]));
    (complete&&linkId(row.id)?exact:uncertain).push(linkId(row.id));
  }
  const candidateIds=[...exact,...uncertain].filter(Boolean);
  return {status:exact.length>1?'ambiguous':uncertain.length?'insufficient':exact.length?'matched':'not_found',candidateIds,
    ...(exact.length===1&&!uncertain.length?{id:exact[0]}:{})};
}

export function taskGraphFields(task,project) {
  return {
    projectOverviewPlanId:linkId(project?.planId),
    ownPlanId:linkId(task.planId),
    projectNodeAssociation:{
      planId:linkId(task.projectPlanId),
      nodeLinks:Array.isArray(task.projectNodeLinks)?task.projectNodeLinks:null,
      nodeIds:Array.isArray(task.projectNodeIds)?task.projectNodeIds:null,
      legacyNodeId:task.projectNodeId??null
    }
  };
}

export async function readProjectGraphs(request,{projectId,production},session){
  const [projects,tasks]=await Promise.all([request('/api/records/projects'),request('/api/records/tasks')]);
  if(!Array.isArray(projects)||!Array.isArray(tasks))throw Object.assign(Error('项目或任务列表不可用'),{code:'INVALID_SITE_DATA'});
  const latest=await request('/api/session');
  if(!latest||latest.actor!==session.actor||latest.username!==session.username||latest.role!==session.role||latest.mustChangePassword)
    throw Object.assign(Error('读取期间账号或权限发生变化'),{code:'HISTORY_CONTEXT_MISMATCH'});
  const matches=projects.filter(project=>project.id===projectId);
  if(matches.length!==1)throw Object.assign(Error('未找到唯一可见项目'),{code:matches.length?'TARGET_AMBIGUOUS':'TARGET_NOT_FOUND'});
  const project=matches[0], rows=tasks.filter(task=>task.projectId===projectId);
  return {scope:'server_returned_visible_list',project:{id:project.id,number:project.number,overviewPlanId:linkId(project.planId)},
    tasks:rows.map(task=>({id:task.id,number:task.number,type:task.type,subject:task.subject,title:task.title,...taskGraphFields(task,project),
      deadlineDiagnosis:taskDeadline(task),standaloneAssociation:taskAssociation(task)})),
    ...(production?{productionMatch:matchProduction(rows.filter(isProductionTask),production,taskProductionEvidence)}:{})};
}

export function planRelations(record,listed,projects,tasks,meta,session,workTasks=[]) {
  if(listed?.id!==record.id || listed.revision!==record.revision)
    throw Object.assign(Error('计划清单与详情版本不一致，请重新读取'),{code:'VERSION_CONFLICT'});
  const id=record.id;
  const linkedProjects=projects.filter(p=>p.planId===id);
  const linkedTasks=tasks.filter(t=>t.planId===id||t.projectPlanId===id);
  return {id,displayId:listed.displayId,revision:record.revision,number:record.current.planNumber,
    owner:record.current.planOwner,schedule:{start:record.current.start||null,
      configuredDeadline:record.current.deadline||null,forecast:listed.forecastDate||null},
    review:record.review?.status,groupId:listed.projectGroupId||null,
    assistantRoles:listed.assistantRoles||{},collaborators:record.collaborators||[],
    permissions:{...planAccess(session,record,listed),canAssociate:!session.mustChangePassword&&meta.canAssociate===true,
      canReviewRecords:!session.mustChangePassword&&meta.reviewer===true},
    projects:linkedProjects.map(p=>({id:p.id,overviewPlanId:id,number:p.number,businessNumber:p.referenceNumber,kind:p.kind,owner:p.owner,
      targetDate:p.targetDate,plannedDate:p.plannedDate,plannedDateSource:p.plannedDateSource,canModify:p.canModify})),
    tasks:linkedTasks.map(t=>({id:t.id,number:t.number,owner:t.owner,projectId:t.projectId,
      ownPlan:t.planId===id,projectPlan:t.projectPlanId===id,
      projectNodeId:t.projectNodeId||null,projectNodePlanId:t.projectPlanId||null,
      ...taskGraphFields(t,projects.find(project=>project.id===t.projectId)),
      taskPlanDate:t.taskPlanDate,projectNodeDate:t.projectNodeDate,targetDate:t.targetDate,
      plannedDate:t.plannedDate,plannedDateSource:t.plannedDateSource,canModify:t.canModify,
      deadlineDiagnosis:taskDeadline(t),standaloneAssociation:taskAssociation(t)})),
    workTasks:workTasks.filter(item=>item.planId===id).map(item=>({
      from:item.from,to:item.to,executor:item.executor,revision:item.revision,
      canAssign:!session.mustChangePassword && item.canAssign===true && item.revision===record.revision,
      canComplete:!session.mustChangePassword && item.canComplete===true && item.revision===record.revision,
      stale:item.revision!==record.revision,deadlineDiagnosis:item.revision===record.revision?edgeDeadline(item):null})),
    graph:branchMap(record.current)};
}

export async function readRelations(request,record,session) {
  const [plans,projects,tasks,meta,workTasks]=await Promise.all(['/api/plans','/api/records/projects',
    '/api/records/tasks','/api/records/meta','/api/work-tasks'].map(path=>request(path)));
  const latestSession=await request('/api/session');
  if(latestSession.actor!==session.actor||latestSession.role!==session.role||latestSession.mustChangePassword!==session.mustChangePassword)
    throw Object.assign(Error('读取期间账号或权限发生变化'),{code:'HISTORY_CONTEXT_MISMATCH'});
  return planRelations(record,plans.find(p=>p.id===record.id),projects,tasks,meta,latestSession,workTasks);
}
