import {assert,equivalent,fail,validDate} from './core.js';
import {changeCompletion} from './task-completion.js';
import {readCompletionSnapshot} from './workspace-results.js';
import {engineeringRead,workspacePath} from './workspace.js';

const kinds=new Map([['FPGA工程','FG'],['硬件工程','HD']]);
const text=x=>typeof x==='string'&&x.trim().length>0;
const identity=s=>({username:s?.username,actor:s?.actor,role:s?.role??null});
const taskPath='/api/records/tasks';
const beforeTask=t=>({id:t.id,projectId:t.projectId,number:t.number,type:t.type,status:t.status??null,
 completedAt:t.completedAt??null,targetDate:t.targetDate??null,startDate:t.startDate??null,planId:t.planId??null,
 projectPlanId:t.projectPlanId??null,projectNodeId:t.projectNodeId??null,projectNodeIds:t.projectNodeIds??null,projectNodeLinks:t.projectNodeLinks??null});
const proof=r=>({number:r.number,url:r.url,libraryComplete:r.libraryComplete===true});
const sorted=rows=>rows.slice().sort((a,b)=>a.number<b.number?-1:a.number>b.number?1:0);
const sameProofs=(a,b)=>equivalent(sorted(a.map(proof)),sorted(b.map(proof)));
const validLink=value=>{
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
  (url.hostname==='dingtalk.com'||url.hostname.endsWith('.dingtalk.com'));}catch{return false;}
};

async function verifyAccount(request,session){
 const fresh=await request('/api/session');
 if(!text(session.username)||!text(session.actor)||fresh?.mustChangePassword||!equivalent(identity(fresh),identity(session)))
  fail('HISTORY_CONTEXT_MISMATCH','原官网账号或角色已变化。');
}

async function getTask(request,{taskId,projectId}){
 const rows=await request(taskPath);
 if(!Array.isArray(rows))fail('INVALID_SITE_DATA','当前账号未收到官网任务清单。');
 const targets=rows.filter(t=>t?.id===taskId);
 if(targets.length!==1)fail(targets.length?'TARGET_AMBIGUOUS':'TARGET_NOT_FOUND','未找到唯一可见任务。');
 const task=targets[0];
 if(task.projectId!==projectId||!text(task.number))fail('TARGET_CHANGED','任务与本次指定项目不符，或无法核对编号。');
 return beforeTask(task);
}

function parseRows(rows){
 if(!Array.isArray(rows)||rows.some(r=>!text(r?.number)))fail('INVALID_SITE_DATA','工程成果清单格式和编号未核实。');
 return sorted(rows.map(r=>({number:r.number,resultName:text(r.resultName)?r.resultName:null,
  version:text(r.version)?r.version:null,status:text(r.status)?r.status:null,
  ...(typeof r.url==='string'?{url:r.url}:{}),libraryComplete:r.libraryComplete===true,
  ...(text(r.taskNumber)?{taskNumber:r.taskNumber}:{})})));
}

async function fetchResults(request,p,kind){
 const path=workspacePath(engineeringRead,{taskId:p.taskId});
 const initial=await request(path);
 if(initial?.kind!==kind||typeof initial.canEdit!=='boolean')fail('INVALID_SITE_DATA','未能核对官网工程成果类型或写权限。');
 const linked=parseRows(initial.linked);
 if(new Set(linked.map(r=>r.number)).size!==linked.length)fail('INVALID_SITE_DATA','官网关联成果编号存在重复。');
 if(!initial.canEdit||!p.number)return {linked,canEdit:initial.canEdit,items:[],occupied:[]};
 const search=await request(workspacePath(engineeringRead,p));
 if(search?.kind!==kind||search.canEdit!==true||!equivalent(parseRows(search.linked),linked))
  fail('VERSION_CONFLICT','工程成果搜索期间权限或关联已变化，请重新预检。');
 return {linked,canEdit:true,items:parseRows(search.items),occupied:parseRows(search.occupied??[])};
}

async function publication(request,kind,number){
 try{
  const raw=await request('/api/engineering-numbers?'+new URLSearchParams({kind,page:1,q:number}));
  if(!Array.isArray(raw?.items)||raw.page!==1||!Number.isSafeInteger(raw.total)||raw.total<raw.items.length||raw.total>raw.items.length)return {state:'unknown'};
  const rows=parseRows(raw.items).filter(r=>r.number===number);
  return rows.length===0?{state:'missing'}:rows.length===1?{state:rows[0].status??'unknown',row:rows[0]}:{state:'ambiguous'};
 }catch{return {state:'unknown'};}
}

async function preflight(request,p,session){
 const task=await getTask(request,p),kind=kinds.get(task.type);
 if(!kind){
  await verifyAccount(request,session);
  return {state:'unsupported_task_type',task,next:'官网工程成果功能仅用于 FPGA 工程和硬件工程；请查看该任务的普通完成审核。'};
 }
 const rows=await fetchResults(request,p,kind);
 const linked=rows.linked.find(r=>r.number===p.number);
 const listed=rows.items.filter(r=>r.number===p.number);
 const occupied=rows.occupied.filter(r=>r.number===p.number);
 let result=linked??(listed.length===1?listed[0]:null),registry;
 if((result&&!result.version||!result&&rows.canEdit)&&!occupied.length&&listed.length<=1){
  registry=await publication(request,kind,p.number);
  if(result&&registry.state==='published'&&registry.row.version)result={...result,version:registry.row.version};
 }
 await verifyAccount(request,session);
 // The task-specific website options are published results. An explicit status
 // still takes precedence. No fallback to a global name or the latest version.
 const published=result&&(result.status==='published'||!linked&&result.status===null);
 let state='ready';
 if(listed.length>1||occupied.length>1||occupied.length>0&&result||registry?.state==='ambiguous')state='ambiguous';
 else if(occupied.length)state='occupied';
 else if(!rows.canEdit&&!linked)state='permission_denied';
 else if(!published)state=result||registry?.row&&registry.state!=='published'?'not_published':
  registry?.state==='missing'?'missing_artifact':registry?.state==='published'?'not_eligible':'missing_or_not_eligible';
 else if(result.version!==p.version)state=result.version?'version_mismatch':'version_unavailable';
 else if(linked)state='already_linked';
 else if(rows.linked.some(r=>r.status!=='published'||!validLink(r.url)||kind==='HD'&&!r.libraryComplete))state='existing_links_require_review';
 const before={identity:identity(session),task,kind,linked:rows.linked,selection:{number:p.number,version:p.version},
  match:result?{number:result.number,version:result.version,resultName:result.resultName,status:result.status}:null};
 return {state,task,kind,canEdit:rows.canEdit,before,...(state==='occupied'&&occupied[0].taskNumber?{occupiedByTaskNumber:occupied[0].taskNumber}:{})};
}

const guidance={ready:'可预览追加关联；官网将再次校验，关联后必须回读。',already_linked:'已关联同一发布版本；保持资料原值，可直接预览完成审核。',
 permission_denied:'当前账号无关联权限；在同一任务的「工程成果」查看权限，或由有权限的人处理。',
 missing_artifact:'当前可见工程编号列表没有此编号；确认编号及发布状态，不创建或借用别的成果。',
 not_eligible:'编号已发布，但不在此任务的可选成果中；请在官网核对适用范围，不走其他入口强行关联。',
 missing_or_not_eligible:'此任务的可选成果中未找到精确发布编号；检查工程编号是否已发布、版本是否正确、且官网是否允许此任务使用。',
 not_published:'只接受已发布且未作废的成果。',ambiguous:'官网返回多条或矛盾的结果；请在该任务的「工程成果」人工核对。',
 occupied:'官网标记成果已用于其他任务；请核对原任务或发布独立成果，不会解除既有关联。',
 version_mismatch:'官网返回版本不同，不自动选最新版。',version_unavailable:'任务成果接口未返回可核对的版本；请在官网核对并手工关联。',
 existing_links_require_review:'已有成果已作废或资料不全；全量保存可能影响原关联，请在官网处理，不自动丢弃或补造资料。'};

export async function readEngineering(request,p,session){
 try{
  const data=await preflight(request,p,session);
  return {...data,next:guidance[data.state]??data.next};
 }catch(error){
  await verifyAccount(request,session);
  const state=error.code==='PERMISSION_DENIED'?'permission_denied':
   ['UNSUPPORTED_BY_SITE','INVALID_SITE_DATA','TARGET_NOT_FOUND','TARGET_TRASHED','SERVER_ERROR','NETWORK_ERROR'].includes(error.code)?'contract_or_target_unavailable':null;
  if(!state)throw error;
  return {state,taskId:p.taskId,projectId:p.projectId,next:guidance[state]??'无法核实此任务或接口。请在官网打开对应项目和任务，查看「工程成果」；未执行写入。'};
 }
}

function blocked(data){
 throw Object.assign(Error(guidance[data.state]??data.next??'官网没有确认工程成果可关联。'),
  {code:data.state==='permission_denied'?'PERMISSION_DENIED':'ENGINEERING_PREFLIGHT_BLOCKED',diagnostic:{state:data.state,
   ...(data.occupiedByTaskNumber?{occupiedByTaskNumber:data.occupiedByTaskNumber}:{}),automaticRetry:false}});
}

export async function runEngineering(request,step,envelope,session){
 const p=step.params,complete=step.op==='records.completeWithEngineering';
 let dispatch='none',association='not_sent',completion='not_sent';
 try{
  if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','工程成果关联和完成审核不支持历史恢复。');
  const basis=await preflight(request,p,session);
  if(!['ready','already_linked'].includes(basis.state))blocked(basis);
  if(!equivalent(basis.before,p.before))fail('VERSION_CONFLICT','任务、当前账号、已有成果或候选已变化，请重新预检。');
  const linked=basis.state==='already_linked';
  assert(validLink(p.url),'请提供实际的 HTTPS 钉钉资料地址。');
  assert(basis.kind!=='HD'||p.libraryComplete===true,'硬件工程需要用户确认对应硬件产品在信息总库中资料已齐全。');
  assert(basis.kind!=='FG'||p.libraryComplete!==true,'FG 成果不填写硬件总库确认。');
  const desired={number:p.number,url:p.url,libraryComplete:basis.kind==='HD'};
  const original=basis.before.linked;
  if(linked&&!sameProofs([original.find(r=>r.number===p.number)],[desired]))
   fail('VERSION_CONFLICT','已有成果的资料与本次输入不同；追加流程不覆盖它，请在官网核对。');
  if(linked&&complete&&original.some(r=>r.status==='published'&&(!validLink(r.url)||basis.kind==='HD'&&!r.libraryComplete)))
   fail('ENGINEERING_PREFLIGHT_BLOCKED','现有有效工程成果的资料不齐，请先在官网核对。');
  const results=linked?original.map(proof):[...original.map(proof),desired];
  const data={taskId:p.taskId,projectId:p.projectId,kind:basis.kind,number:p.number,version:p.version,
   retained:original.map(r=>r.number),association:linked?'no_change':'append',proof:desired};
  let review;
  if(complete){
   assert(p.completedAt&&validDate(p.completedAt)&&p.note.trim(),'请填写实际完成日期和说明。');
   review=await readCompletionSnapshot(request,p.taskId,session,{includeWorkflow:true});
   if(!equivalent(p.completionBefore,review.status))fail('VERSION_CONFLICT','完成审核状态已变化，请重新预览。');
   if(!review.status.availableActions.includes('submit'))fail('PERMISSION_DENIED','官网未向当前账号开放提交完成审核。');
   if(!review.usesEngineering)fail('UNSUPPORTED_BY_SITE','官网未为此任务返回工程成果型完成审核。');
   data.completion={action:'submit',completedAt:p.completedAt,note:p.note,expectedStatus:'pending'};
   data.steps=['关联并回读工程成果','确认任务和审核依据未变化','提交完成审核并回读'];
  }
  if(envelope.mode==='preview')return {targetId:p.taskId,data:{...data,atomic:false,
   notice:complete?'两次非原子写入；第一步生效后若第二步受阻，不撤销或自动重试。仅提交完成审核，不批准。':
    '仅追加成果，原数据保留；官网无原子版本条件。',
   permission:{decision:complete?'review':'direct',basis:'records.engineeringResults.canEdit',writeAttempted:false}},serverVerified:false};
  await verifyAccount(request,session);
  const url=workspacePath(engineeringRead,{taskId:p.taskId});
  const readBack=async()=>{
   const observed=await fetchResults(request,{taskId:p.taskId},basis.kind);
   const task=await getTask(request,p);
   await verifyAccount(request,session);
   return {observed,task};
  };
  const matches=async observed=>{
   const selected=observed.linked.find(r=>r.number===p.number&&r.status==='published');
   const version=selected?.version??(selected?(await publication(request,basis.kind,p.number)).row?.version:null);
   return version===p.version&&sameProofs(observed.linked,results)&&original.every(old=>
    observed.linked.some(row=>equivalent(row,old)));
  };
  if(!linked){
   dispatch='association';
   let receipt;
   try{receipt=await request(url,'POST',{results});}
   catch(error){
    if(error.outcome==='not_executed'||['PERMISSION_DENIED','VERSION_CONFLICT','TARGET_NOT_FOUND','INVALID_SITE_DATA','NOT_LOGGED_IN','TARGET_TRASHED'].includes(error.code)){
     association='not_executed';error.outcome='not_executed';
    }
    throw error;
   }
   if(!Array.isArray(receipt?.linked)||!sameProofs(parseRows(receipt.linked),results))
    fail('SERVER_NOT_CONFIRMED','官网保存回执未能确认工程成果集合。');
   const {observed,task}=await readBack();
   if(!await matches(observed))fail('SERVER_NOT_CONFIRMED','工程成果写后回读与本次追加内容不符，请核对原回执。');
   await verifyAccount(request,session);
   association='saved';
   if(!equivalent(task,basis.task))fail('TARGET_CHANGED','成果已关联，但任务日期、状态或计划节点发生变化。');
  }else association='no_change';
  dispatch='none';
  if(!complete)return {targetId:p.taskId,data:{...data,association,status:linked?'no_change':'saved'},noChange:linked,serverVerified:true};
  const fresh=await readCompletionSnapshot(request,p.taskId,session,{includeWorkflow:true});
  const expected=results.filter(r=>r.number===p.number||original.some(old=>old.number===r.number&&old.status==='published'));
  const provesSelection=rows=>Array.isArray(rows)&&rows.every(r=>text(r?.number))&&
   rows.some(r=>r.number===p.number&&r.version===p.version)&&sameProofs(rows,expected);
  if(!fresh.usesEngineering||fresh.workflowRevision!==review.workflowRevision||
     !fresh.status.availableActions.includes('submit')||!provesSelection(fresh.engineering))
   fail('VERSION_CONFLICT','关联结果未进入完成审核，或原审核周期和权限已变化；未提交完成审核。');
  const result=await changeCompletion(async(path,method,body)=>{
   if(method==='POST'){dispatch='completion';completion='unknown';}
   return request(path,method,body);
  },{params:{taskId:p.taskId,action:'submit',before:fresh.status,note:p.note,completedAt:p.completedAt,evidence:[]}},envelope,session,{
   verifyBeforeSubmit(task){if(!equivalent(beforeTask(task),basis.task))fail('TARGET_CHANGED','任务字段在提交前发生变化。');},
   verifySubmission(observed,saved){return provesSelection(observed.evidence)&&
    saved.status===basis.task.status&&(saved.completedAt??null)===basis.task.completedAt;}
  });
  completion='submitted';
  return {targetId:p.taskId,data:{...data,association,completion:result.data,status:'pending'},serverVerified:true};
 }catch(error){
  const explicit=error.outcome==='not_executed'||['PERMISSION_DENIED','VERSION_CONFLICT','TARGET_NOT_FOUND','INVALID_SITE_DATA'].includes(error.code);
  // Once a successful response or any first-stage effect exists, never infer
  // non-execution from a later HTTP failure. Do not replay either step.
  if(dispatch==='association'&&error.outcome!=='not_executed')association=association==='saved'?'saved':'unknown';
  if(dispatch==='completion'&&error.outcome==='not_executed')completion='not_executed';
  error.outcome=association==='saved'||association==='unknown'||completion==='unknown'?'unconfirmed':
   dispatch==='none'||explicit?'not_executed':'unconfirmed';
  error.targetId=p.taskId;
  if(dispatch!=='none'||association==='saved')error.diagnostic={...(error.diagnostic??{}),association,completion,automaticRetry:false};
  throw error;
 }
}