import {assert,clone,equivalent,fail,validDate} from './core.js';
import {ApiAdapter} from './api.js';
import {digest} from './local-store.js';

export const scopedPlanOp='plan.scopedUpdate';
const order=['history.undo','review.submit','progress.complete'];
const planPath=id=>'/api/plans/'+encodeURIComponent(id);
const eligibleReview=record=>['draft','modified','rejected'].includes(record.review?.status);
const strings=values=>values.every(value=>typeof value==='string'&&value.trim());
const edgeKey=row=>JSON.stringify([row.fromNodeId,row.toNodeId]);
const projection=record=>({id:record.id,revision:record.revision,current:record.current,review:record.review,
 projectGroupId:record.projectGroupId,forecastDate:record.forecastDate});
const contentWithoutBaseline=({baseline,...current})=>current;
const uncertain=(id,reason)=>({id,status:'unconfirmed',reason});

// Same-plan writes are version-dependent, so the only supported DAG here is a
// chain (any explicit subset). Cross-plan ready previews still use mdy_batch.
export function validateScopedPlan(step){
 const {target,params}=step;
 assert(target?.id&&Number.isInteger(target.version)&&!target.number&&!target.owner,'范围操作需要稳定计划 ID 和明确版本');
 let preceding=null,index=-1;
 const ids=new Set();
 for(const entry of params.actions){
  const next=order.indexOf(entry.op);
  assert(!ids.has(entry.id)&&next>index&&equivalent(entry.dependsOn,preceding?[preceding]:[]),'同图动作须唯一，并明确依赖紧邻的前一步');
  ids.add(entry.id);index=next;preceding=entry.id;
  if(entry.op==='history.undo')assert(entry.before!==entry.after,'备注变化必须明确且不同');
  if(entry.op==='progress.complete')assert(new Set(entry.edges.map(edgeKey)).size===entry.edges.length&&entry.date&&validDate(entry.date),'需要唯一的前置连线和有效的确认日期');
 }
}

export async function scopedPlanUpdate(step,env,{identity,autoReview,history,request,analyse,guard}){
 const {id,version}=step.target,{actions,reportMilestoneNodeId}=step.params,path=planPath(id);
 const restoring=actions.find(a=>a.op==='history.undo');
 const submitting=actions.find(a=>a.op==='review.submit');
 const recording=actions.find(a=>a.op==='progress.complete');
 const read=async()=>{
  const record=await request(path);
  if(record?.id!==id||!Number.isInteger(record.revision)||!Array.isArray(record.current?.nodes)||!Array.isArray(record.current?.edges))fail('TARGET_CHANGED','无法回读原计划');
  return record;
 };
 const acting=async()=>{
  const a=await identity();
  if(a.pagePlanId!==id||!strings([a.accountId,a.username,a.actor,a.role])||a.mustChangePassword!==false)fail('SCOPED_CONTEXT_CHANGED','请在原已核验账号的标签打开该计划');
  return a;
 };
 const sameActor=async(a)=>{if(!equivalent(await acting(),a))fail('SCOPED_CONTEXT_CHANGED','账号、角色或目标页面发生变化');};
 const note=async(base,actor)=>{
  if(!restoring)return null;
  const state=await history.list(actor),entry=state.entries?.[state.cursor-1];
  if(!state.canUndo||state.pending||state.partial||!entry?.applied||entry.historyId!==restoring.historyId||!equivalent(entry.targets,[id]))
   fail('SCOPED_NOTE_CHANGED','指定备注不是可撤销的最新单计划记录');
  const preview=await history.preview(actor,{},'undo'),[change]=preview.changes??[];
  const expected={domain:'nodes',id:restoring.nodeId,fields:[{field:'content',before:restoring.before,after:restoring.after}]};
  if(!preview.canRestore||preview.conflicts?.length||preview.changes?.length!==1||change.targetId!==id||change.historyId!==restoring.historyId||change.lifecycle||
     !equivalent(change.diff,[expected])||preview.basis?.[id]?.kind!=='active'||!equivalent(projection(preview.basis[id].record),projection(base)))
   fail('SCOPED_NOTE_CHANGED','撤销影响不再只包含已列明的备注差异');
  return preview.reviewToken;
 };
 const actor=await acting();
 let base=await read();
 if(base.revision!==version)fail('VERSION_CONFLICT','计划版本已变化，需重新预览');
 // This compound path is deliberately limited to the plan owner and website administrators.
 // Do not borrow an assistant's unrelated permissions or guess the behavior of another role.
 if(actor.role!=='admin'&&base.current.planOwner!==actor.actor)fail('PERMISSION_DENIED','此流程只支持当前计划负责人或网站管理员');
 const requireReview=async(record)=>{
  await sameActor(actor);
  if(!eligibleReview(record)||await autoReview()!==true)fail('SCOPED_AUTO_REVIEW_UNAVAILABLE','官网未显示此计划可用的「提交并自动审核」入口；不改用普通送审');
 };
 const localHistory=await history.list(actor.actor);
 if(localHistory.pending||localHistory.partial)fail('HISTORY_SNAPSHOT_INCOMPLETE','先核对同账号未确认的历史，不自动重放');
 const noteToken=await note(base,actor.actor);
 const patchedNote=record=>{
  const current=clone(record.current);
  if(restoring){const node=current.nodes.find(n=>n.id===restoring.nodeId);if(node?.content!==restoring.before)fail('SCOPED_NOTE_CHANGED','原备注已经变化');node.content=restoring.after;}
  return current;
 };
 const afterNote=patchedNote(base);
 if(submitting)await requireReview(base);
 // Keep native operation IDs separate from HistoryManager's index:planId slots.
 const apiStep=(action,record)=>({id:'scoped/'+action.op,op:action.op,target:{id,version:record.revision},
  params:action.op==='progress.complete'?{updates:action.edges.map(edge=>({...edge,actualCompleteDate:action.date}))}:{}});
 const session={...actor,mustChangePassword:false};
 // Preflight the fixed downstream parameters BEFORE the first write. Only the
 // approval state and baseline are conditional; no new edge/date can be inferred.
 const shadow={...base,current:afterNote};
 const previewApi=new ApiAdapter(async endpoint=>{
  if(endpoint===path)return clone(shadow);
  if(endpoint==='/api/session')return session;
  fail('SCOPED_PREVIEW_UNAVAILABLE','无法静态核对本次写入');
 });
 if(submitting){
  await previewApi.run(apiStep(submitting,base),{...env,mode:'preview'});
  shadow.review={status:'approved'};shadow.current={...afterNote,baseline:afterNote.baseline??{}};
 }
 const progressImpact=recording? (await previewApi.run(apiStep(recording,base),{...env,mode:'preview'})).data.after.edges : null;
 if(reportMilestoneNodeId&&!base.current.nodes.some(n=>n.id===reportMilestoneNodeId))fail('TARGET_NOT_FOUND','指定的简报节点不在计划内');
 await sameActor(actor);
 if(!equivalent(projection(await read()),projection(base)))fail('VERSION_CONFLICT','准备期间计划已变化');
 const seal=await digest({actor,base:projection(base),actions,reportMilestoneNodeId:reportMilestoneNodeId??null,noteToken,autoReview:!!submitting});
 if(env.mode==='preview')return {serverVerified:false,data:{seal,plan:{id,version,number:base.current.planNumber,title:base.current.title,owner:base.current.planOwner},actor,
  actions:actions.map(action=>action.op==='progress.complete'?{...action,priorDates:action.edges.map(edge=>({ ...edge,
   date:base.current.edges.find(e=>e.from===edge.fromNodeId&&e.to===edge.toNodeId).completedAt??null}))}:action),
  report:{status:'draft_only',milestoneNodeId:reportMilestoneNodeId??null},
  notice:'只确认显示的动作和依赖。审核结果以官网为准；待审、不明确或影响变化时停止。前项可能已生效，不能整批撤销或重放。'}};
 if(env.mode!=='execute'||guard?.scopedSeal!==seal||typeof guard.verifyStage!=='function')fail('SCOPED_CONFIRMATION_REQUIRED','只能执行本次明确确认的范围预览');

 const parts=[];
 const stopped=(reason,status='stopped',draft)=>({targetId:id,serverVerified:status!=='unconfirmed'&&status!=='not_executed',afterVersion:base.revision,
  ...(status==='not_executed'?{outcome:status}:{}),
  data:{scopedPlanUpdate:true,status,parts,notRun:actions.filter(a=>!parts.some(p=>p.id===a.id)).map(a=>a.id),reason,...(draft?{draft}:{})}});
 // Guard the real POST as well as the staged read/preview. Native version
 // conditions remain in force; this is not an atomic website transaction.
 const assertCurrent=async()=>{
  await guard.verifyStage();await sameActor(actor);
  if(!equivalent(projection(await read()),projection(base)))fail('VERSION_CONFLICT','上一步回读后的版本或业务状态发生变化');
 };
 for(const action of actions){
  let dispatched=false;
  try{
   await assertCurrent();
   const restoringNow=action.op==='history.undo',submittingNow=action.op==='review.submit';
   if(submittingNow)await requireReview(base);
   const beforePost=async()=>{if(submittingNow)await requireReview(base);await assertCurrent();dispatched=true;};
   let result,undoVersion;
   if(restoringNow){
    const token=await note(base,actor.actor);
    if(token!==noteToken)fail('SCOPED_NOTE_CHANGED','原历史记录变化');
    const undo=await history.restore(actor.actor,actor.role,token,env.requestId,beforePost);
    if(undo?.status!=='success'||!equivalent(undo.outcomes?.map(x=>[x.targetId,x.parent,x.status,x.serverVerified]),[[id,action.historyId,'success',true]])){
     if(undo?.outcomes?.every(x=>x.outcome==='not_executed'))dispatched=false;
     fail('SCOPED_UNDO_NOT_CONFIRMED','指定备注的恢复未得到确认');
    }
    undoVersion=undo.outcomes[0].afterVersion;
   }else{
    const api=new ApiAdapter(request,{expectedActor:actor.actor,beforeSubmit:beforePost});
    if(!submittingNow){
     const fresh=await api.run(apiStep(action,base),{...env,mode:'preview'});
     if(!equivalent(fresh.data?.after?.edges,progressImpact))fail('SCOPED_IMPACT_CHANGED','实际日期预览的影响已变化');
     if(equivalent(fresh.data.before,fresh.data.after)){parts.push({id:action.id,status:'no_change',revision:base.revision});continue;}
    }
    result=await api.run(apiStep(action,base),env);
   }
   await guard.verifyStage();await sameActor(actor);
   const actual=await read(),status=actual.review?.status;
   if((restoringNow&&undoVersion!==actual.revision)||(result&&(!result.serverVerified||result.targetId!==id||result.afterVersion!==actual.revision||!equivalent(projection(result.data),projection(actual)))))
    fail('SERVER_NOT_CONFIRMED','原步骤回执与计划回读不一致');
   if(restoringNow&&!equivalent(actual.current,afterNote)||submittingNow&&!equivalent(contentWithoutBaseline(actual.current),contentWithoutBaseline(base.current))||
      !restoringNow&&!submittingNow&&!equivalent(actual.current,{...base.current,edges:progressImpact})||
      actual.projectGroupId!==base.projectGroupId||restoringNow&&actual.forecastDate!==base.forecastDate||
      !submittingNow&&!equivalent(actual.review,base.review)||submittingNow&&base.current.baseline&&!equivalent(actual.current.baseline,base.current.baseline))
    fail('SCOPED_IMPACT_CHANGED','官网回读发现未在确认范围内的影响');
   base=actual;parts.push({id:action.id,status:submittingNow&&status==='submitted'?'pending':'applied',revision:base.revision});
   if(submittingNow&&status!=='approved')return stopped('官网已提交待审；不再审核或登记日期','pending');
   if(submittingNow&&recording&&!base.current.baseline)return stopped('官网审核通过，但没有回读到固定稿；未登记实际日期');
  }catch(error){
   if(dispatched&&error.outcome!=='not_executed'){parts.push(uncertain(action.id,error.message));return stopped('用原账号查询原 jobId/requestId；不要重发','unconfirmed');}
   parts.push({id:action.id,status:'not_executed',reason:error.message});
   return stopped('重新核对变动；只为仍未执行的剩余动作重新预览',parts.some(p=>['applied','no_change'].includes(p.status))?'stopped':'not_executed');
  }
 }
 try{
  await assertCurrent();const native=await analyse(base.current);await assertCurrent();
  return stopped(null,'success',draftReport(base,native,reportMilestoneNodeId));
 }catch{return stopped('写入结果已回读；最终简报读取未确认，请仅重新读取，不重发写入','stopped');}
}

export function draftReport(record,native,selected){
 const {nodes,edges}=record.current, incoming=id=>edges.filter(e=>e.to===id);
 const candidates=nodes.filter(node=>{
  const unfinished=incoming(node.id).filter(e=>!e.completedAt);
  return unfinished.length&&unfinished.every(e=>incoming(e.from).every(p=>p.completedAt));
 });
 const milestone=selected?candidates.find(n=>n.id===selected):candidates.length===1?candidates[0]:null;
 const rate=native?.completionRate,completionPercent=native?.available===true&&typeof rate==='number'&&Number.isFinite(rate)&&rate>=0&&rate<=100?rate:null;
 const forecastDate=record.forecastDate&&validDate(record.forecastDate)?record.forecastDate:null;
 const nextMilestone=milestone?{id:milestone.id,name:milestone.name,owner:milestone.owner||null,basis:'ready incoming work in final plan'}:null;
 const work=edges.filter(e=>!e.dashed),completed=work.filter(e=>e.completedAt).length;
 const known=value=>value??'待核实';
 return {status:'draft',sent:false,source:{planId:record.id,revision:record.revision},title:record.current.title,completionPercent,forecastDate,nextMilestone,
  work:{completed,remaining:work.length-completed,scope:'non_dummy_plan_edges'},
  text:`进度简报｜${record.current.title}\n已完成：${completed} 条工作连线；完成率：${completionPercent===null?'待核实':completionPercent+'%'}；预计完成：${known(forecastDate)}。\n剩余：${work.length-completed} 条工作连线；下一里程碑：${known(nextMilestone?.name)}${nextMilestone?.owner?'；负责人：'+nextMilestone.owner:''}。`,
  ...(milestone?{}:{milestoneCandidates:candidates.map(n=>({id:n.id,name:n.name,owner:n.owner||null}))})};
}