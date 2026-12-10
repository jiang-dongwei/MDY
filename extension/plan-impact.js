import {validDate} from './core.js';

const observedDate=value=>value===''||value===null||(typeof value==='string'&&validDate(value));
const date=value=>observedDate(value)?value||null:null;

export function forecastDelta(before,after){
 return {source:'plan.forecastDate',status:observedDate(before)&&observedDate(after)?'observed':'unknown',
  before:date(before),after:date(after),changed:observedDate(before)&&observedDate(after)?date(before)!==date(after):null};
}

// No read-only site contract evaluates these checks against an unsaved graph or association.
const siteChecks=()=>({newMissingNodes:{status:'unknown'},overdue:{status:'unknown'},
 notice:'网站未提供针对未保存变更的待办与逾期计算；不能据此断定没有新增缺项或逾期。'});

const edgeIds=e=>({from:e.from,to:e.to});
const edgeKey=e=>JSON.stringify([e.from,e.to]);
const indexed=items=>new Map(items.map(e=>[edgeKey(e),e]));
const readyStarts=plan=>{
 const unfinished=new Set(plan.edges.filter(e=>!e.completedAt).map(e=>e.to));
 return new Set(plan.nodes.filter(n=>!unfinished.has(n.id)).map(n=>n.id));
};

export function planImpact(before,after){
 const previous=before.current,oldEdges=indexed(previous.edges),newEdges=indexed(after.edges);
 const oldReady=readyStarts(previous),newReady=readyStarts(after);
 const actualDates=[],predecessorCompletion=[];
 for(const [key,e] of newEdges){
  const old=oldEdges.get(key);
  if(!old)continue;
  if(e.completedAt!==old.completedAt)actualDates.push({...edgeIds(e),before:date(old.completedAt),after:date(e.completedAt)});
  if(!e.completedAt&&!old.completedAt&&oldReady.has(e.from)!==newReady.has(e.from))
   predecessorCompletion.push({...edgeIds(e),beforeAllCompleted:oldReady.has(e.from),afterAllCompleted:newReady.has(e.from)});
 }
 const oldNodes=new Set(previous.nodes.map(n=>n.id)),newNodes=new Set(after.nodes.map(n=>n.id));
 return {scope:'target_plan_only',planId:before.id,revision:before.revision,reviewStatus:before.review?.status??null,
  inputs:{start:{before:date(previous.start),after:date(after.start)},deadline:{before:date(previous.deadline),after:date(after.deadline)}},
  graph:{addedNodes:[...newNodes].filter(id=>!oldNodes.has(id)),removedNodes:[...oldNodes].filter(id=>!newNodes.has(id)),
   addedEdges:[...newEdges].filter(([key])=>!oldEdges.has(key)).map(([,e])=>edgeIds(e)),
   removedEdges:[...oldEdges].filter(([key])=>!newEdges.has(key)).map(([,e])=>edgeIds(e)),actualDates,predecessorCompletion},
  forecast:forecastDelta(before.forecastDate,undefined),siteChecks:siteChecks(),
  notice:'节点、连线和前置完成状态是根据预览图计算的，不代表网站排程、实际开工或审核结果。'};
}

function observedLinks(rows){
 if(!Array.isArray(rows))return null;
 const links=[];
 for(const row of rows){
  const id=row?.id??row?.nodeId;
  if(!['string','number'].includes(typeof id)||!String(id).trim()||typeof row.isKey!=='boolean')return null;
  links.push({nodeId:String(id),isKey:row.isKey});
 }
 return new Set(links.map(l=>l.nodeId)).size===links.length?links:null;
}

export function nodeLinkImpact(task,graph,after){
 const before=observedLinks(task.projectNodeLinks),samePlan=task.projectPlanId===graph.planId||(!task.projectPlanId&&before?.length===0);
 const ids=rows=>new Map(rows.map(row=>[row.nodeId,row.isKey]));
 let delta=null;
 if(before&&samePlan){
  const a=ids(before),b=ids(after);
  delta={added:after.filter(n=>!a.has(n.nodeId)),removed:before.filter(n=>!b.has(n.nodeId)),
   keyFlagChanges:after.filter(n=>a.has(n.nodeId)&&a.get(n.nodeId)!==n.isKey)
    .map(n=>({nodeId:n.nodeId,before:a.get(n.nodeId),after:n.isKey}))};
 }
 return {scope:'task_node_association_only',taskId:task.id,projectId:task.projectId,
  association:{status:delta?'projected':'unknown_baseline',planId:graph.planId,previousPlanId:task.projectPlanId??null,before,after,delta},
  graphNodesDeleted:false,dates:{currentPlanned:date(task.plannedDate),currentProjectNode:date(task.projectNodeDate),projected:{status:'unknown'}},
  siteChecks:siteChecks(),notice:'关联变更不删除图节点；应以保存或审核生效后的网站回读为准。'};
}

export function recordLinkImpact(record,kind,planId,listed){
 return {scope:kind==='project'?'project_overview_plan_link':'task_own_plan_link',recordId:record.id,
  association:{before:record.planId??null,after:planId||null},
  candidatePlan:listed?{id:listed.id,revision:listed.revision??null,forecastDate:date(listed.forecastDate)}:null,
  dates:{currentPlanned:date(record.plannedDate),currentTarget:date(record.targetDate),projected:{status:'unknown'}},
  siteChecks:siteChecks(),notice:'候选计划的当前预测不是关联生效后的计划日期，不能据此推算缺项或逾期。'};
}