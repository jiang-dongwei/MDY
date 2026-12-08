import {assert,equivalent,fail} from './core.js';

const settingsPath=id=>'/api/records/project-task-types?id='+encodeURIComponent(id);
const qualityPath=id=>'/api/records/project-checks/detail?id='+encodeURIComponent(id);
const issueFor=type=>'missing:'+type;
const actor=session=>({username:session?.username,actor:session?.actor});

export async function readTaskTypes(request,projectId){
 const data=await request(settingsPath(projectId));
 if(typeof data?.canEdit!=='boolean'||!Array.isArray(data.rows))fail('INVALID_SITE_DATA','任务类型接口未返回预期设置与权限');
 const rows=data.rows.map(row=>{
  if(typeof row?.type!=='string'||!row.type.trim()||!Number.isSafeInteger(row.count)||row.count<0||
     (row.reason!=null&&typeof row.reason!=='string'))fail('INVALID_SITE_DATA','任务类型行无效');
  return {type:row.type,count:row.count,reason:row.reason||'',notRequired:!!row.reason};
 });
 if(new Set(rows.map(row=>row.type)).size!==rows.length)fail('INVALID_SITE_DATA','任务类型不唯一');
 return {canEdit:data.canEdit,rows:rows.sort((a,b)=>a.type<b.type?-1:a.type>b.type?1:0)};
}

async function snapshot(request,projectId){
 const data=await readTaskTypes(request,projectId),detail=await request(qualityPath(projectId));
 if(!Array.isArray(detail?.rows))fail('INVALID_SITE_DATA','项目质量待办未返回明细');
 const related=detail.rows.filter(r=>typeof r?.key==='string'&&r.key.startsWith('missing:'));
 if(new Set(related.map(row=>row.key)).size!==related.length)fail('INVALID_SITE_DATA','项目缺项待办不唯一');
 const todos=Object.fromEntries(related.map(r=>[r.key,{excluded:r.excluded??'',resolved:!!r.resolved,closed:!!r.closed}]));
 return {...data,todos};
}

export async function readProjectTaskTypes(request,projectId,session){
 const before=await snapshot(request,projectId);
 const fresh=await request('/api/session');
 if(!session.username||fresh?.mustChangePassword||!equivalent(actor(fresh),actor(session)))fail('HISTORY_CONTEXT_MISMATCH','账号会话已变化');
 return {projectId,...before,before:{projectId,identity:actor(session),...before}};
}

const pending=todo=>!!todo&&!todo.excluded&&!todo.resolved&&!todo.closed;
const todoMatches=(todo,row)=>row.notRequired
 ? !todo||todo.excluded===row.reason&&!pending(todo)
 : !todo?.excluded&&(row.count>0||pending(todo)||todo?.closed===true);

export async function changeProjectTaskType(request,step,envelope,session){
 const p=step.params,identity=actor(session),issue=issueFor(p.type);
 if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','项目任务类型设置不支持历史恢复');
 const verifyIdentity=async()=>{
  const fresh=await request('/api/session');
  if(!identity.username||!identity.actor||fresh?.mustChangePassword||!equivalent(actor(fresh),identity))fail('HISTORY_CONTEXT_MISMATCH','账号会话已变化');
 };
 const basis=await snapshot(request,p.projectId),row=basis.rows.find(r=>r.type===p.type);
 if(!basis.canEdit)fail('PERMISSION_DENIED','网站未授予当前账号本项目的任务类型编辑权限');
 if(!equivalent(p.before,{projectId:p.projectId,identity,...basis}))fail('VERSION_CONFLICT','项目任务类型或待办状态已变化，请重新读取并预览');
 if(!row)fail('TARGET_NOT_FOUND','项目未返回此任务类型');
 if(row.count&&!row.notRequired)fail('PERMISSION_DENIED','已有此类型任务，官网不允许标记为不需要');
 const reason=p.notRequired?p.reason?.trim()||'':'';
 assert(!p.notRequired||reason&&reason.length<=500,'不需要此类型必须填写 1–500 字的原因');
 assert(p.notRequired||!p.reason?.trim(),'恢复任务类型检查时不填写原因');
 const after={...row,reason,notRequired:p.notRequired},beforeTodo=basis.todos[issue]??null;
 const notice='官网未提供原子版本条件。确认后会重新比较项目设置和待办，提交窗口内的并发仍由官网处理。';
 const data={projectId:p.projectId,type:p.type,before:row,after,beforeTodo,notice};
 if(envelope.mode==='preview')return {data:{...data,permission:{decision:'direct',basis:'records.projectTaskTypes.canEdit',reason:'网站允许编辑此项目的任务类型',writeAttempted:false}},serverVerified:false};
 await verifyIdentity();
 if(equivalent(after,row)){
  if(!todoMatches(beforeTodo,row))fail('VERSION_CONFLICT','任务类型与相关待办状态不一致，请先核对');
  return {data:{...data,todo:beforeTodo,status:'no_change'},noChange:true,serverVerified:true};
 }
 let response;
 try{response=await request('/api/records/project-checks','POST',{projectId:p.projectId,issue,action:p.notRequired?'exclude':'restore',reason});}
 catch(error){
  error.outcome??=['PERMISSION_DENIED','VERSION_CONFLICT','INVALID_SITE_DATA','NOT_LOGGED_IN','TARGET_NOT_FOUND'].includes(error.code)?'not_executed':'unconfirmed';
  if(error.outcome!=='unconfirmed')throw error;
  try{await verifyIdentity();const observed=await snapshot(request,p.projectId);await verifyIdentity();
   error.diagnostic={automaticRetry:false,setting:observed.rows.find(r=>r.type===p.type)??null,todo:observed.todos[issue]??null};
  }catch{error.diagnostic={automaticRetry:false,status:'read_failed'};}
  throw error;
 }
 try{
  await verifyIdentity();const observed=await snapshot(request,p.projectId);await verifyIdentity();
 const saved=observed.rows.find(r=>r.type===p.type),todo=observed.todos[issue]??null;
  const unchanged=equivalent(basis.rows.filter(r=>r.type!==p.type),observed.rows.filter(r=>r.type!==p.type));
  const settingVerified=equivalent(saved,after),todoVerified=todoMatches(todo,after);
  if(response?.status==='pending'||!settingVerified||!unchanged||!todoVerified){
   const diagnostic={settingVerified,todoVerified,todoVisible:!!todo,otherTypesUnchanged:unchanged,automaticRetry:false};
   throw Object.assign(Error('未同时核实任务类型、原因和相关待办，请先回读，不要重发'),{code:'SERVER_NOT_CONFIRMED',diagnostic});
  }
  return {data:{...data,after:saved,todo,todoStatus:todo?.excluded?'excluded':pending(todo)?'pending':todo?.closed?'closed':'absent',status:'saved'},serverVerified:true};
 }catch(error){error.outcome='unconfirmed';throw error;}
}