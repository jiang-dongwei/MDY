import {fail} from './core.js';
import {commissionRead,taskCompletionRead,workspacePath} from './workspace.js';
import {edgeDeadline,projectStagePage,stageDiagnosis,taskDeadline} from './record-diagnostics.js';

async function sameSession(request,session,reason){
 const latest=await request('/api/session');
 if(latest?.actor!==session.actor||latest.username!==session.username||latest.role!==session.role||latest.mustChangePassword)
  fail('HISTORY_CONTEXT_MISMATCH',reason);
}

function requireData(condition,description){
  if(!condition)fail('INVALID_SITE_DATA',description);
}

function localPage(items,{page=1,size}){
  const total=items.length;
  page=Math.min(page,Math.max(1,Math.ceil(total/size)));
  return {items:items.slice((page-1)*size,page*size),total,page,pageSize:size,scope:'server_returned_visible_list'};
}

function requestPage(rows,params){
  requireData(Array.isArray(rows),'审核接口未返回当前账号可见的申请列表');
  const {kind,status}=params,q=(params.q||'').trim().toLocaleLowerCase('zh-CN');
  const filtered=rows.filter(row=>{
    if(kind&&row.kind!==kind||status&&row.status!==status)return false;
    if(!q)return true;
    const p=row.payload||{};
    return [p.taskNumber,p.planNumber,p.shortName,p.title,p.subject,p.boardName,p.referenceNumber,row.applicant,row.reviewer]
      .some(value=>String(value||'').toLocaleLowerCase('zh-CN').includes(q));
  });
  return localPage(filtered,{size:100,...params});
}

function boardPage(data,params){
  requireData(data?.categories&&typeof data.categories==='object'&&!Array.isArray(data.categories)&&Array.isArray(data.items),
    '板卡接口未返回类别和记录列表');
  const q=(params.q||'').trim().toLowerCase();
  const filtered=data.items.filter(row=>(!params.kind||row.kind===params.kind)&&
    (!q||[row.number,...(row.versions||[]).map(v=>v.name)].some(name=>String(name??'').toLowerCase().includes(q))));
  return {...localPage(filtered,{size:50,...params}),categories:data.categories};
}

const amount=value=>Number.isSafeInteger(value)&&value>=0;
function commissionSummary(data,projectId){
  requireData(data?.p?.id===projectId&&Array.isArray(data.items)&&Array.isArray(data.versions)&&Array.isArray(data.keys),
    '项目提成接口未返回对应项目的分配信息');
  const moneyFields=['total','retention','paid','held','remaining','available'];
  const implemented=data.items.map(item=>{
    requireData(moneyFields.every(field=>Number.isSafeInteger(item?.[field])),'已实施的分配金额格式未核实');
    return {key:item.key,label:item.label,owner:item.owner,...Object.fromEntries(moneyFields.map(field=>[field,item[field]]))};
  });
  const customer=data.p.kind==='customer';
  const versions=data.versions.map(version=>{
    requireData(Array.isArray(version?.data?.items),'分配单未返回已核实格式的项目');
    const items=version.data.items.map(item=>{
      requireData(amount(item?.total)&&Array.isArray(item.stages),'分配单未返回已核实格式的金额和分期');
      const retention=Math.round(item.total*.1),regular=item.total-retention;
      let basisPoints=0;
      const installments=item.stages.map((stage,index)=>{
        requireData(amount(stage?.share),'分配单分期比例格式未核实');
        const previous=Math.round(regular*basisPoints/10000);
        basisPoints+=stage.share;
        const limit=Math.round(regular*basisPoints/10000);
        const node=data.keys.find(key=>key.id===stage.node);
        return {period:index+1,periodAmount:limit-previous,cumulativeAmount:limit,cumulativeShareBasisPoints:basisPoints,
          ...(item.key==='lead'?{}:{keyNode:stage.evidence||node?.name||stage.node||null}),
          ...(customer?{collectionThreshold:stage.threshold,collectionThresholdUnit:stage.mode==='amount'?'fen':'sales_basis_points'}:{})};
      });
      return {key:item.key,label:item.label,owner:item.owner,total:item.total,regular,retention,installments,
        ...(customer&&amount(item.rate)?{grossProfitRateBasisPoints:item.rate}:{}),
        ...(amount(item.prior)&&item.prior>0?{historicallyPaid:item.prior}:{})};
    });
    return {id:version.id,status:version.status,itemCount:items.length,total:items.reduce((n,item)=>n+item.total,0),
      retention:items.reduce((n,item)=>n+item.retention,0),items};
  });
  return {projectId,projectKind:data.p.kind,currency:'CNY',amountUnit:'fen',implemented,versions};
}

async function digest(values){
  const bytes=new TextEncoder().encode(JSON.stringify(values));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}

async function taskCompletionStatus(data,taskId,session){
  requireData(typeof data?.enabled==='boolean','站点未返回任务完成审核的启用状态');
  if(!data.enabled)return {taskId,enabled:false,availableActions:[]};
  const {task,review}=data;
  requireData(typeof task?.number==='string'&&task.number&&(task.id===undefined||task.id===taskId),
    '站点未返回对应任务的完成审核记录');
  const state=review?.state??null;
  const availableActions=[];
  const hasCycle=Number.isSafeInteger(review?.cycle)&&review.cycle>=1;
  if(data.canSubmit===true&&(!review||hasCycle&&['missing','returned'].includes(state)))availableActions.push('submit');
  if(data.approver===true&&hasCycle&&state==='pending')availableActions.push('reject','approve');
  const revision=await digest([session.username,session.actor,data.review,data.task,data.engineering,data.events]);
  const approval=Array.isArray(data.events)?data.events.findLast(event=>event.action==='approve'&&event.cycle===review?.cycle):null;
  const approverName=typeof review?.approved_by==='string'?review.approved_by:approval?.actor;
  return {taskId,revision,enabled:true,taskNumber:task.number,taskStatus:task.status??null,
    actualCompletionDate:task.completedAt??null,reviewDate:review?.completion_date??null,
    reviewState:state,reviewCycle:review?.cycle??null,
    approver:typeof data.approver==='boolean'?data.approver:null,approvedBy:state==='approved'&&typeof approverName==='string'&&approverName?approverName:null,
    availableActions};
}

async function readTaskSchedule(request,taskId,session){
 const data=await request('/api/records/tasks');
 requireData(Array.isArray(data),'站点没有返回任务清单');
 const matches=data.filter(task=>task.id===taskId), task=matches[0];
 if(matches.length!==1)fail(matches.length?'TARGET_AMBIGUOUS':'TARGET_NOT_FOUND','未找到唯一可见任务');
 let completion;
 try{
  const read=await taskCompletionStatus(await request(workspacePath(taskCompletionRead,{taskId})),taskId,session);
  completion=read.enabled&&(read.taskNumber!==task.number||read.taskStatus!==(task.status??null)||read.actualCompletionDate!==(task.completedAt??null))?
   {status:'unknown',code:'VERSION_CONFLICT',availableActions:[]}:read;
 }catch(error){
  if(!['PERMISSION_DENIED','TARGET_NOT_FOUND','TARGET_TRASHED','UNSUPPORTED_BY_SITE','INVALID_SITE_DATA'].includes(error.code))throw error;
  completion={status:'unknown',code:error.code,availableActions:[]};
 }
 await sameSession(request,session,'账号状态发生变化，未返回任务进度信息');
 return {taskId,taskNumber:task.number,projectId:task.projectId??null,...taskDeadline(task),completion};
}

export async function readCompletionSnapshot(request,taskId,session,{includeWorkflow=false}={}){
  const data=await request(workspacePath(taskCompletionRead,{taskId}));
  const latest=await request('/api/session');
  if(latest?.actor!==session.actor||latest.username!==session.username||latest.role!==session.role||latest.mustChangePassword)
    fail('HISTORY_CONTEXT_MISMATCH','账号状态发生变化，未返回完成审核信息');
  const status=await taskCompletionStatus(data,taskId,session);
  return {status,usesEngineering:Array.isArray(data.engineering),engineering:data.engineering??null,evidence:data.review?.evidence??null,
    ...(includeWorkflow?{workflowRevision:await digest([session.username,session.actor,session.role,data.review,data.task,data.events,data.canSubmit,data.approver])}:{})};
}

export async function readWorkspace(request,op,params,session){
  if(op===taskCompletionRead)return (await readCompletionSnapshot(request,params.taskId,session)).status;
  if(op==='records.taskSchedule')return readTaskSchedule(request,params.taskId,session);
  if(op==='records.projectStageStatus'){
    const page=await projectStagePage(request,params.projectId);
    await sameSession(request,session,'账号状态发生变化，未返回项目阶段信息');
    return stageDiagnosis(page,params.projectId,params.stage);
  }
  let data;
  try{data=await request(workspacePath(op,params));}
  catch(error){
    // The website's error text for this endpoint is also private; keep only its classification.
    if(op===commissionRead)fail(error.code||'SERVER_ERROR','当前账号未能读取该项目的提成分配');
    throw error;
  }
  if(op===commissionRead){
    await sameSession(request,session,'账号状态发生变化，未返回提成分配信息');
    return commissionSummary(data,params.projectId);
  }
  if(op==='records.requestPage')return requestPage(data,params);
  if(op==='records.boardPage')return boardPage(data,params);
  if(op==='records.projectCodex'&&params.id){
    requireData(Array.isArray(data?.items),'站点未返回该项目的 Codex 明细');
  }else if((op==='records.projectTodos'&&Object.keys(params).length)||['records.projectPage','records.taskPage','records.planPage','records.workPage','records.projectCodex','records.projectSubmissionPage'].includes(op)){
    requireData(Array.isArray(data?.items)&&Number.isSafeInteger(data.total)&&data.total>=0&&
      Number.isSafeInteger(data.page)&&data.page>0&&Number.isSafeInteger(data.pageSize??data.size)&&(data.pageSize??data.size)>0,
      '站点没有返回该查询的分页结果；不能用旧的无分页列表推算筛选结果');
  }
  if(op==='records.workPage')return {...data,items:data.items.map(row=>row.planId?{...row,deadlineDiagnosis:edgeDeadline(row)}:row)};
  return data;
}