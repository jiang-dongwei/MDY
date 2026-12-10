import {assert,equivalent,fail,validDate} from './core.js';
import {readCompletionSnapshot} from './workspace-results.js';
import {taskCompletionRead,workspacePath} from './workspace.js';

export async function changeCompletion(request,step,envelope,session,{verifyBeforeSubmit,verifySubmission}={}){
 const {taskId,action,before,note='',completedAt,evidence}=step.params;
 if(envelope.execution?.backup)fail('UNSUPPORTED_BY_SITE','完成审核不支持历史恢复');
 assert(['submit','reject','approve'].includes(action),'没有此完成审核操作');
 const read=()=>readCompletionSnapshot(request,taskId,session);
 const {status:current}=await read();
 if(!current.availableActions.includes(action))fail('PERMISSION_DENIED','官网未向当前账号开放此任务的该操作');
 if(!equivalent(before,current))fail('VERSION_CONFLICT','完成审核记录已变化，请重新读取并预览');
 const payload={action,note};
 if(current.reviewCycle!=null)payload.cycle=current.reviewCycle;
 if(action==='submit'){
  assert(completedAt&&validDate(completedAt)&&Array.isArray(evidence)&&note.trim(),'请提供有效的实际完成日期、非空完成说明和对应的成果');
  payload.completedAt=completedAt;
  payload.evidence=evidence;
 }else{
  assert(completedAt===undefined&&evidence===undefined,'审批不能改写完成日期或成果');
  if(action==='reject')assert(note.trim(),'请填写退回原因');
 }
 const task=async()=>{
  const rows=(await request('/api/records/tasks')).filter(t=>t.id===taskId&&t.number===current.taskNumber);
  if(rows.length!==1)fail('TARGET_CHANGED','未找到唯一的原任务');
  return rows[0];
 };
 const original=await task();
 const retained=t=>[t.projectId,t.startDate,t.targetDate,t.projectPlanId,t.projectNodeLinks,t.projectNodeIds,t.projectNodeId,t.planId];
 const data={taskId,taskNumber:current.taskNumber,before:current,action,payload,permission:{decision:'review',basis:'task.completion',writeAttempted:false}};
 if(envelope.mode!=='execute')return {data,serverVerified:false};
 await verifyBeforeSubmit?.(original);
 try{
  await request(workspacePath(taskCompletionRead,{taskId}),'POST',payload);
 }catch(error){
  error.outcome??=['VERSION_CONFLICT','PERMISSION_DENIED','INVALID_SITE_DATA','NOT_LOGGED_IN','TARGET_TRASHED'].includes(error.code)?'not_executed':'unconfirmed';
  throw error;
 }
 try{
  const saved=await task(),observed=await read(),after=observed.status;
  const state={submit:'pending',reject:'returned',approve:'approved'}[action];
  const cycle=current.reviewCycle??0;
  if(after.reviewState!==state||after.taskNumber!==current.taskNumber||
     (action==='submit'?!(after.reviewCycle>=1&&[cycle,cycle+1].includes(after.reviewCycle)&&after.reviewDate===completedAt):after.reviewCycle!==cycle)||
     !equivalent(retained(original),retained(saved))||after.taskStatus!==saved.status||
     after.actualCompletionDate!==(saved.completedAt??null)||
     (action==='approve'&&(saved.status!=='已完成'||saved.completedAt!==current.reviewDate))||
     (verifySubmission&&!verifySubmission(observed,saved,original)))
   fail('SERVER_NOT_CONFIRMED','官网尚未确认目标状态，请回读原任务');
  return {data:{taskId,action,after,status:state},serverVerified:true};
 }catch(error){error.outcome='unconfirmed';throw error;}
}
