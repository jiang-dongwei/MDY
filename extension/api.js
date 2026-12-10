import {planAccess,readRelations,readProjectGraphs} from './plan-relations.js';
import {engineeringRead,workspaceReads} from './workspace.js';
import {readEngineering} from './engineering-results.js';
import {readWorkspace} from './workspace-results.js';
import {recordReads,recordWrites,runRecord} from './records.js';
import {readProjectTaskTypes} from './project-task-types.js';
import {edgePermission,permission,readPermission} from './permissions.js';
import {inspectFlow,enforceFlow} from './flow-check.js';
import {verifySaved} from './recovery.js';
import {fail,assert,clone,edge,nativePlan,validatePlan,validDate,equivalent,operationId} from './core.js';
import {validateStep,batchOperations} from './validation.js';
import {auditGraph,simplifyDummies,expectedDuration,transitiveEdges} from './graph.js';
import {mergeTasks,splitTask} from './task-transform.js';
import {editNodes,planDiff,requestedChanges} from './local-edits.js';
import {forecastDelta,planImpact} from './plan-impact.js';
export const reads={'plan.list':'/api/plans','project.list':'/api/project-groups','group.list':'/api/visibility-groups','task.list':'/api/work-tasks','site.session':'/api/session','user.list':'/api/assignees'};
export const writes=['plan.create','plan.update','plan.replace','plan.copy','plan.archive','plan.delete','plan.restore','node.create','node.update','node.remove','node.reorder','edge.create','edge.update','edge.remove','schedule.updateInputs','progress.update','progress.complete','review.submit','review.approve','review.reject','history.restore','project.create','project.assignPlan','group.create','group.update','group.remove','group.assign'];
writes.push('plan.setBusinessAssistant');
writes.push('plan.addOtherAssistant');
writes.push('plan.restoreSnapshot','node.batchUpdate','node.renumber');
writes.push('graph.simplify','plan.batch');
writes.push('task.merge','task.split');
writes.push('task.assign','task.updateStatus',...recordWrites);
Object.assign(reads,recordReads);
function websiteState(record){
 const reviewStatus=record?.review?.status??null;
 return {reviewStatus,label:reviewStatus==='submitted'?'待审核':reviewStatus==='approved'?'审核通过':
  ['draft','modified','rejected'].includes(reviewStatus)?'已保存（未通过审核）':'已回读，审核状态未知'};
}
async function verifyProgressAccount(request,session){
 const fresh=await request('/api/session');
 if(!fresh?.actor||fresh.actor!==session.actor||fresh.username!==session.username||fresh.role!==session.role||fresh.mustChangePassword)
  fail('HISTORY_CONTEXT_MISMATCH','登记实际完成日期期间账号或权限已变化');
}
export async function canEditPlan(request, record, session) {
 if (session.mustChangePassword || !session.actor) return false;
 if (planAccess(session,record).canEdit) return true;
 const plans=await request('/api/plans');
 return planAccess(session,record,plans.find(plan=>plan.id===record.id)).canEdit;
}

// The plan editor's date picker saves the edge through the ordinary plan change API.
function setActualCompletion(plan, review, params) {
 assert(plan.baseline && review?.status === 'approved', '请先确认固定稿并通过审核，再登记实际完成日期');
 const seen=new Set();
 for(const row of params.updates??[params]){
  const edge=plan.edges.find(e=>e.from===row.fromNodeId&&e.to===row.toNodeId);
  assert(edge&&!seen.has(edge),'实际日期连线不存在或重复');seen.add(edge);
  assert(validDate(row.actualCompleteDate),'实际完成日期无效');edge.completedAt=row.actualCompleteDate;
 }

 const completed = plan.edges.filter(e => e.completedAt);
 if (!completed.length) return;
 assert(plan.start && validDate(plan.start), '请先选择有效的项目开工日期');
 const predecessors = new Map();
 for (const e of plan.edges) {
  if (!predecessors.has(e.to)) predecessors.set(e.to, []);
  predecessors.get(e.to).push(e);
 }
 for (const e of completed) {
  const incoming = predecessors.get(e.from) || [];
  assert(e.completedAt >= plan.start, '实际完成日期不能早于开工日期');
  assert(incoming.every(p => p.completedAt), '连线 ' + e.from + '→' + e.to + ' 的前置工作尚未全部完成');
  assert(incoming.every(p => p.completedAt <= e.completedAt), '连线 ' + e.from + '→' + e.to + ' 的完成日期早于前置工作完成日期');
 }
}

const batchEdgePreview = Symbol('batchEdgePreview');
function planBatchPermission(session,before,target,id){
 const basis='plan.batch.owner_import', reviewStatus=before.review?.status??null;
 // Restrict the assertion to the owner's ordinary save route, not general edit access.
 const owner=planAccess(session,before).owner;
 const bound=target.id===id&&before.id===id&&Number.isInteger(target.version)&&target.version===before.revision;
 const direct=owner&&bound&&['draft','modified','rejected'].includes(reviewStatus);
 return {...permission(direct?'direct':'unknown',basis,direct?'当前账号是该版本计划的负责人；批量编辑只保存计划，不送审。最终由网站校验并回读。':'未能确认此账号和审核状态下可直存；请核对影响，不自动送审。'),
  targetId:id,revision:before.revision,reviewStatus};
}

export class ApiAdapter{
 constructor(request,options={}){this.request=request;this.options=options;}
 async resolve(t={}){if(t.id)return t.id;assert(typeof t.number==='string','target.id 或 number 必填');const items=(await this.request('/api/plans')).filter(p=>p.planNumber===t.number&&(!t.owner||p.planOwner===t.owner));if(items.length!==1)fail(items.length?'TARGET_AMBIGUOUS':'TARGET_NOT_FOUND');return items[0].id;}
 async run(s,e){
  const trace={};try{return await this.runInternal(s,e,trace);}catch(error){
   if(trace.projectPosted){error.outcome='unconfirmed';throw error;}
   if(recordWrites.includes(s.op)||error.outcome&&!trace.progressReadback)throw error;
   if(writes.includes(s.op)){
    // A progress read failure after an acknowledged POST cannot prove write refusal.
    const conflict=error.code==='VERSION_CONFLICT'&&!trace.progressReadback;
    error.outcome=!trace.progressReadback&&(conflict||['PERMISSION_DENIED','NOT_LOGGED_IN','INVALID_SCHEMA','INVALID_SITE_DATA','PLAN_NUMBER_CONFLICT'].includes(error.code)||!trace.submitted)?'not_executed':'unconfirmed';
    if(conflict||trace.submitted){
     try{const id=trace.id||await this.resolve(s.target);
      if(trace.progressSession)await verifyProgressAccount(this.request,trace.progressSession);
      const latest=await this.request('/api/plans/'+encodeURIComponent(id));
      if(trace.progressSession){
       if(latest?.id!==id)fail('INVALID_SITE_DATA','回读的计划 ID 不匹配');
       await verifyProgressAccount(this.request,trace.progressSession);
      }
      error.diagnostic={status:'read',latestVersion:latest.revision,latest,changedSinceRead:trace.before?planDiff(trace.before.current,latest.current):null,requestedFields:requestedChanges(s,latest.current),basisNote:trace.before?.revision===s.target?.version?'列出执行前读取与冲突后回读差异':'旧版本全文未提供，不能断言哪些字段发生冲突；列出拟改字段的最新值，请核对',choices:['保留网站最新内容，重新生成局部修改','核对冲突字段后提出新的明确修改'],automaticRetry:false};
     }catch(readError){error.diagnostic={status:'failed',code:readError.code||'READ_FAILED',automaticRetry:false};}
     if(conflict)error.message='网站上的计划刚刚发生了变化，本次修改未执行。'+(error.diagnostic.status==='read'?'已读取最新内容，请查看差异。':'最新内容暂未读到，请稍后只读查询。');
    }
   }if(trace.id)error.targetId=trace.id;throw error;
  }
 }
 async runInternal(s,e,trace){validateStep(s);const p=s.params||{},t=s.target||{},op=s.op;
 if(op==='plan.delete'&&p.permanent)fail('UNSUPPORTED_BY_SITE','已核实前端仅有 trash/undelete；未发现硬删接口');
 const isWrite=writes.includes(op);if(!isWrite&&!reads[op]&&!['plan.get','plan.export','node.list','edge.list','progress.read','review.status','history.list','graph.relations','graph.inspect','site.permissions'].includes(op))fail('UNSUPPORTED_BY_SITE','未核实此操作的真实站点契约');
 if(e.mode==='validate')return {data:{valid:true,contract:'frontend-observed',authorization:'not_checked'},serverVerified:false};
 await this.options.onPhase?.('checking');
 const session=await this.request('/api/session');
 if(this.options.expectedActor&&session.actor!==this.options.expectedActor)fail('HISTORY_CONTEXT_MISMATCH','账号发生变化，停止执行');
 if(!session.actor)fail('NOT_LOGGED_IN');if(session.mustChangePassword)fail('PERMISSION_DENIED','请先在网站完成密码设置');
 if(op==='site.permissions')return {data:await readPermission(this.request,session,p),serverVerified:true};
 if(op==='group.list'&&session.role!=='admin')fail('PERMISSION_DENIED','计划站仅允许管理员查看可见性分组');
 if((op.startsWith('group.')||['review.approve','review.reject'].includes(op))&&session.role!=='admin')fail('PERMISSION_DENIED');
 if (['plan.create','plan.copy'].includes(op) && p.owner && p.owner !== session.actor && session.role !== 'admin') {
  fail('PERMISSION_DENIED','当前账号只可为自己创建计划；指定其他负责人需管理员权限。');
 }
 if(recordWrites.includes(op))return await runRecord(async(path,method,body)=>{
  if(method==='POST')try{await this.options.beforeSubmit?.();}catch(error){error.outcome='not_executed';throw error;}
  return this.request(path,method,body);
 },s,e,session);
 if(op==='records.projectTaskTypes')return {data:await readProjectTaskTypes(this.request,p.projectId,session),serverVerified:true};
 if(op==='records.projectGraphs')return {data:await readProjectGraphs(this.request,p,session),serverVerified:true};
 if(op===engineeringRead)return {targetId:p.taskId,data:await readEngineering(this.request,p,session),serverVerified:true};
 if(Object.hasOwn(workspaceReads,op))return {data:await readWorkspace(this.request,op,p,session),serverVerified:true};
 if(reads[op])return {data:await this.request(reads[op]),serverVerified:true};
 if(['task.assign','task.updateStatus'].includes(op)){
 const planId=await this.resolve(t),items=await this.request('/api/work-tasks');
 const matches=items.filter(x=>x.planId===planId&&x.from===p.fromNodeId&&x.to===p.toNodeId);
 if(matches.length!==1)fail(matches.length?'TARGET_AMBIGUOUS':'TARGET_NOT_FOUND','工作任务表未找到唯一任务；任务可能尚不满足网站展示条件');
 const item=matches[0],assign=op==='task.assign',field=assign?'executor':'completedAt',value=assign?p.executor:p.actualCompleteDate;
 if(!(assign?item.canAssign:item.canComplete))fail('PERMISSION_DENIED');
 if(t.version!==undefined&&t.version!==item.revision)fail('VERSION_CONFLICT');
 if(!assign)assert(validDate(value),'完成日期无效');
 if(e.mode==='preview')return {data:{before:item[field],after:value,field,permission:edgePermission(item,op)},serverVerified:false};
 if(e.execution?.backup)fail('UNSUPPORTED_BY_SITE','工作任务表不支持快照恢复，未写入');
 const operation=await operationId(e.requestId,s.id);await this.options.beforeSubmit?.();trace.submitted=true;trace.id=planId;await this.request('/api/work-tasks/update','POST',{planId,index:item.index,from:item.from,to:item.to,field,value,baseRevision:item.revision,operation});
 const after=(await this.request('/api/work-tasks')).find(x=>x.planId===planId&&x.from===item.from&&x.to===item.to);
 if(!after||after[field]!==value)fail('SERVER_NOT_CONFIRMED');
 return {targetId:planId,beforeVersion:item.revision,afterVersion:after.revision,data:after,serverVerified:true};
 }
 let path,id,before,current,backupId,changes,flowCheck,canManage;
 const progressEdit=op==='progress.update'||op==='progress.complete';
 if(op==='plan.create'){
  assert(!t.id&&!t.number,'新建独立计划不能指定现有计划目标');
  id=await operationId(e.requestId,s.id,'plan.create');current=nativePlan(p,session.actor);path='/api/plans';
  const visible=await this.request('/api/plans');
  if(!Array.isArray(visible))fail('INVALID_SITE_DATA','未能核对当前可见的计划编号。');
  const existing=visible.find(row=>row.id===id||row.planNumber===current.planNumber);
  if(existing)throw Object.assign(Error('当前可见计划已有该编号或请求 ID。请回读现有计划，不要重复创建。'),{code:'PLAN_NUMBER_CONFLICT',diagnostic:{existingPlanId:existing.id,automaticRetry:false}});
 }
 else if(op.startsWith('project.')||op.startsWith('group.')){
 if(e.execution?.backup)fail('UNSUPPORTED_BY_SITE','项目/权限配置快照恢复未核实，未执行写入');
 const endpoint=op.startsWith('project.')?'/api/project-groups':'/api/visibility-groups',actions={'project.create':'create','project.assignPlan':'assign','group.create':'create','group.update':'rename','group.remove':'delete','group.assign':'assign'};
 if(op==='project.assignPlan' && session.role!=='admin'){
  const listed=(await this.request('/api/plans')).find(item=>item.id===p.planId);
  if(!listed || listed.planOwner!==session.actor)fail('PERMISSION_DENIED','只有计划负责人或管理员可调整所属项目组');
 }
 if(e.mode==='preview')return {data:{endpoint,action:actions[op],params:p},serverVerified:false};
 await this.options.beforeSubmit?.();trace.submitted=true;
 try{await this.request(endpoint,'POST',{...p,action:actions[op]});}
 catch(error){if(op==='project.create'&&['TARGET_TRASHED','VERSION_CONFLICT'].includes(error.code))error.outcome='not_executed';throw error;}
 if(op==='project.create')trace.projectPosted=true;
 const data=await this.request(endpoint),groups=Array.isArray(data)?data:data.groups||[];let verified=false;
 if(op==='project.create')verified=groups.filter(g=>g.number===p.number&&g.name===p.name&&g.owner===p.owner).length===1;
 if(op==='project.assignPlan'){const plans=await this.request('/api/plans');verified=plans.some(x=>x.id===p.planId&&(x.projectGroupId||'')===p.groupId);}
 if(op==='group.create')verified=groups.filter(g=>g.name===p.name).length===1;
 if(op==='group.update')verified=groups.some(g=>g.id===p.groupId&&g.name===p.name);
 if(op==='group.remove')verified=!groups.some(g=>g.id===p.groupId);
 if(op==='group.assign')verified=(data.people||[]).some(x=>x.name===p.name&&(x.groupId||'')===p.groupId);
 if(!verified)fail('SERVER_NOT_CONFIRMED','操作已提交，但列表回读未匹配预期字段');
 return {data,serverVerified:true};
 }else{
 if(op==='plan.restore'){
 assert(typeof t.id==='string'&&t.id,'恢复必须指定稳定 ID');const trash=await this.request('/api/trash'),entry=trash.find(x=>x.id===t.id);if(!entry)fail('TARGET_NOT_FOUND');if(t.version!==undefined&&t.version!==entry.revision)fail('VERSION_CONFLICT');if(session.role!=='admin'&&entry.planOwner!==session.actor)fail('PERMISSION_DENIED');if(e.mode==='preview')return {data:{operation:op,targetId:t.id,revision:entry.revision,before:null,after:entry.current||entry,notice:'将此计划从垃圾桶恢复；保留其现有内容'},serverVerified:false};const operation=await operationId(e.requestId,s.id);await this.options.beforeSubmit?.();trace.submitted=true;trace.id=t.id;const result=await this.request('/api/plans/'+encodeURIComponent(t.id)+'/undelete','POST',{baseRevision:entry.revision,operation});const after=await this.request('/api/plans/'+encodeURIComponent(t.id));if(after.revision!==result.revision)fail('SERVER_NOT_CONFIRMED');return {targetId:t.id,afterVersion:after.revision,data:after,serverVerified:true,websiteState:websiteState(after)};
 }
 id=await this.resolve(t);path='/api/plans/'+encodeURIComponent(id);before=await this.request(path);current=clone(before.current);
 if(['plan.get','plan.export'].includes(op))return {targetId:id,afterVersion:before.revision,data:before,serverVerified:true};
 if(op==='graph.relations')return {targetId:id,afterVersion:before.revision,data:await readRelations(this.request,before,session),serverVerified:true};
 if(op==='graph.inspect')return {data:auditGraph(current),serverVerified:true};
 if(op==='node.list'||op==='edge.list')return {data:current[op==='node.list'?'nodes':'edges'],serverVerified:true};
 if(op==='progress.read'||op==='review.status')return {data:op==='review.status'?before.review:current.edges.map(x=>({from:x.from,to:x.to,completedAt:x.completedAt})),serverVerified:true};
 if(op==='history.list')fail('UNSUPPORTED_BY_SITE','当前前端已禁用逐次编辑历史读取；不能伪造历史');
 canManage = session.role === 'admin' || current.planOwner === session.actor;
 if(progressEdit){
  if(before.id!==id||!Number.isSafeInteger(before.revision)||before.revision<0)fail('INVALID_SITE_DATA','未能核对登记实际完成日期的计划和版本');
  trace.progressSession=session;
 }
 if (!canManage) {
  const contentEdit = batchOperations.includes(op) || op === 'plan.batch' || op === 'review.submit' || progressEdit;
  if (!contentEdit || !await canEditPlan(this.request, before, session)) fail('PERMISSION_DENIED');
 }
 trace.id=id;trace.before=clone(before);
 if(t.versionFrom!==undefined)fail('INVALID_SCHEMA','versionFrom 必须由执行器关联到已确认步骤');
 if(['node.batchUpdate','node.renumber'].includes(op))assert(Number.isInteger(t.version),'局部批量修改必须提供读取依据版本');
 if(t.version!==undefined&&t.version!==before.revision)fail('VERSION_CONFLICT');
 if(op==='review.submit'){
  if(['submitted','approved'].includes(before.review?.status))fail('REVIEW_STATUS_CHANGED','计划已待审核或审核通过，不重复提交。');
  assert(!!current.start&&validDate(current.start),'请先保存有效的项目开工日期');
  assert(Array.isArray(current.edges)&&current.edges.length>0,'计划至少需要一条连线才能提交');
 }
 if(['review.approve','review.reject'].includes(op)&&before.review?.status!=='submitted')fail('REVIEW_STATUS_CHANGED','仅待审核计划可通过或退回。');
 if(op==='plan.setBusinessAssistant'){
  assert(t.id===id&&Number.isInteger(t.version),'需要稳定计划 ID 和当前版本');
  const route=path+'/collaborators';
  const settings=await this.request(route);
  if(!settings.canManage||!canManage)fail('PERMISSION_DENIED');
  const names=settings.accounts;
  const oldBusiness=settings.roles?.business||'';
  const oldName=oldBusiness?names.find(a=>a.username===oldBusiness)?.name:'';
  if(oldName!==p.expectedBusiness)fail('VERSION_CONFLICT','原业务助理已变化');
  const selected=names.filter(a=>a.name===p.businessAssistant);
  const allowed=await this.options.businessCandidates?.();
  assert(selected.length===1&&Array.isArray(allowed)&&allowed.includes(p.businessAssistant),'请在对应计划打开设置助理，核对网站业务助理选项');
  const members=settings.members.map(name=>{
   const matches=names.filter(a=>a.name===name);
   assert(matches.length===1,'无法核对原协作者');
   return matches[0].username;
  });
  const body={usernames:members,technicalAssistant:settings.roles?.technical||'',businessAssistant:selected[0].username};
  const data={before:oldName,after:p.businessAssistant,planTitle:current.title};
  if(e.mode==='preview')return {targetId:id,data,serverVerified:false};
  if(oldBusiness===body.businessAssistant)return {targetId:id,data,serverVerified:true,noChange:true};
  await this.options.beforeSubmit?.();
  trace.submitted=true;
  await this.request(route,'POST',body);
  const saved=await this.request(route);
  if(saved.roles?.business!==body.businessAssistant||(saved.roles?.technical||'')!==body.technicalAssistant)fail('SERVER_NOT_CONFIRMED');
  return {targetId:id,data,serverVerified:true};
 }
 if(op==='plan.addOtherAssistant'){
  assert(t.id===id&&Number.isInteger(t.version),'需要稳定计划 ID 和当前版本');
  const route=path+'/collaborators';
  const settings=await this.request(route);
  if(settings.canManage!==true||!canManage)fail('PERMISSION_DENIED');
  const accountFor=name=>{
   const matches=settings.accounts.filter(account=>account.name===name);
   assert(matches.length===1,'无法唯一匹配协作者');
   return matches[0].username;
  };
  assert(p.assistant!==current.planOwner,'负责人不能作为其他助理');
  // The site can include the owner in the member list, but the owner is not a collaborator.
  const withoutOwner=members=>members.filter(name=>name!==current.planOwner);
  const expected=new Set([...withoutOwner(settings.members),p.assistant]);
  const usernames=[...expected].map(accountFor);
  const technicalAssistant=settings.roles?.technical||'';
  const businessAssistant=settings.roles?.business||'';
  const data={planTitle:current.title,membersBefore:settings.members,add:p.assistant,technicalAssistant,businessAssistant};
  if(e.mode==='preview')return {targetId:id,data:{...data,permission:{decision:'direct',basis:'plan.collaborators.canManage',writeAttempted:false}},serverVerified:false};
  if(settings.members.includes(p.assistant))return {targetId:id,data,serverVerified:true,noChange:true};
  await this.options.beforeSubmit?.();
  trace.submitted=true;
  await this.request(route,'POST',{usernames,technicalAssistant,businessAssistant});
  const saved=await this.request(route);
  const observed=withoutOwner(saved.members);
  if(observed.length!==expected.size||![...expected].every(name=>observed.includes(name))||
     (saved.roles?.business||'')!==businessAssistant||(saved.roles?.technical||'')!==technicalAssistant)fail('SERVER_NOT_CONFIRMED');
  return {targetId:id,data,serverVerified:true};
 }
 if(op==='plan.batch'){
 assert(Number.isInteger(t.version),'批量修改必须提供读取依据版本');
 let virtual=clone(before);
 // A second legacy edge may still be invalid while the first is being repaired.
 // The outer adapter validates the complete graph before issuing the single write.
 const validateAtEnd = p.changes.every(change=>change.op==='edge.update');
 const local=new ApiAdapter(async(endpoint,method,body)=>{
  if(endpoint==='/api/session')return session;
  if(endpoint==='/api/plans' && !method)return [{id,assistantEditable:true}]; // Outer batch already checked this plan.
  assert(endpoint===path||endpoint===path+'/import'||endpoint===path+'/change','批量操作不能访问其他目标或服务');
  if(method==='POST')virtual={...virtual,current:clone(body.current),revision:virtual.revision+1};
  return clone(virtual);
 },{[batchEdgePreview]:validateAtEnd});
 for(const [index,change] of p.changes.entries()){
  assert(batchOperations.includes(change.op),'不支持的批量子操作');
  await local.run({id:'local'+index,op:change.op,target:{id,version:virtual.revision},params:change.params},{protocol:e.protocol,requestId:e.requestId,mode:'execute'});
 }
 current=virtual.current;changes={...planDiff(before.current,current),localChanges:p.changes.length,submission:'one_version_protected_request'};
 }
 if(op==='graph.simplify')current=simplifyDummies(current).plan;
 if(op==='task.merge'||op==='task.split'){const transformed=(op==='task.merge'?mergeTasks:splitTask)(current,p);current=transformed.plan;changes={...transformed.changes,durationComparison:{beforeDays:expectedDuration(before.current),afterDays:expectedDuration(current),scope:'本地CPM期望工期，不含资源日历；网站日期以回读为准'}};}
 if(op==='plan.copy'){id=crypto.randomUUID();path='/api/plans';current={...current,planNumber:p.number,planOwner:p.owner||session.actor,title:p.title||current.title,baseline:null,edges:current.edges.map(x=>({...x,completedAt:''}))};assert(p.number,'副本需要新 number');}
 if(op==='plan.update'||op==='schedule.updateInputs'){const fields={title:'title',priority:'priority',startDate:'start',deadlineDate:'deadline'};for(const [k,v]of Object.entries(p.set||{})){assert(fields[k]&&typeof v==='string','不允许修改字段 '+k);current[fields[k]]=v;}}
 if(op==='plan.replace'){assert(p.replace===true,'全量替换需要 replace:true');current=nativePlan({priority:current.priority,...p,number:current.planNumber,owner:current.planOwner},session.actor);}
 if(op==='plan.restoreSnapshot'){
 const snapshot=await this.options.loadSnapshot?.(p.backupId);assert(snapshot&&snapshot.targetId===id,'快照不存在或不属于目标计划');
 if(snapshot.actor!==session.actor)fail('PERMISSION_DENIED','不能恢复另一登录身份保存的快照');
 current=clone(snapshot.record.current);assert(current.planOwner===before.current.planOwner&&current.planNumber===before.current.planNumber,'快照身份字段与当前记录不一致');
 }
 if(['node.batchUpdate','node.renumber'].includes(op)){const transformed=editNodes(current,op,p);current=transformed.plan;changes=transformed.changes;}
 if(op.startsWith('node.')&&!['node.batchUpdate','node.renumber'].includes(op)){let index=current.nodes.findIndex(n=>n.id===p.id);if(op==='node.create'){current.nodes.push({id:p.id,name:p.name,content:p.content||'',owner:p.ownerName||''});}else if(op==='node.reorder'){assert(Array.isArray(p.ids)&&p.ids.length===current.nodes.length&&new Set(p.ids).size===p.ids.length&&p.ids.every(x=>current.nodes.some(n=>n.id===x)),'ids 必须是节点全集排列');current.nodes=p.ids.map(id=>current.nodes.find(n=>n.id===id));}else{assert(index>=0,'节点不存在');if(op==='node.remove'){assert(!current.edges.some(x=>x.from===p.id||x.to===p.id),'先删除关联连线');current.nodes.splice(index,1);if(current.positions)delete current.positions[p.id];}else{for(const [k,v]of Object.entries(p.set||{})){assert(['name','content','owner'].includes(k)&&typeof v==='string','节点字段无效');current.nodes[index][k]=v;}}}}
 if(progressEdit) setActualCompletion(current, before.review, p);
 if(op.startsWith('edge.')){let i=current.edges.findIndex(x=>x.from===p.fromNodeId&&x.to===p.toNodeId);if(op==='edge.create')current.edges.push(edge(p));else{assert(i>=0,'连线不存在');if(op==='edge.remove')current.edges.splice(i,1);else{const x=current.edges[i];if(p.estimateDays)x.upper=edge({...p}).upper;if(p.dashed!==undefined){assert(typeof p.dashed==='boolean','dashed 必须 boolean');x.dashed=p.dashed;}if(p.executor!==undefined)x.executor=p.executor;}}}
 }
 if(op==='edge.update'){const changed=current.edges.find(x=>x.from===p.fromNodeId&&x.to===p.toNodeId);assert(!changed.dashed||changed.upper.split('-').every(x=>Number(x)===0),'虚任务必须是零耗时，请明确设置estimateDays三个0');}
 const mergePreview = e.mode === 'preview' && (op === 'task.merge' ||
  op === 'plan.batch' && p.changes.some(change => ['task.merge','node.remove'].includes(change.op)));
 if (mergePreview) changes.redundantEdges = transitiveEdges(current.edges);
 if(!this.options[batchEdgePreview])validatePlan(current);
 if(!p.flowCheck&&['plan.create','plan.batch'].includes(op))flowCheck={format:'pass',drawing:'unverified',dependencies:'unverified',duration:'unverified',business:'not_independently_verified',canSubmit:true,notice:'未附确认图纸清单：原图一致性、工作开始约束与工期映射未核实；网站保存状态单独报告。'};if(p.flowCheck)flowCheck=e.mode==='preview'?inspectFlow(p.flowCheck,current):enforceFlow(p.flowCheck,current);assert(validDate(current.start)&&validDate(current.deadline)&&current.edges.every(x=>validDate(x.completedAt||'')),'日期无效');
 if(e.mode==='preview' && before?.current && (op.startsWith('edge.')||op.startsWith('node.')||['plan.batch','schedule.updateInputs'].includes(op))){
  const projectedDays=expectedDuration(current);
  let previousDays=null;
  try{previousDays=expectedDuration(before.current);}catch(error){if(error.code!=='INVALID_SCHEMA')throw error;}
  changes={...(changes||planDiff(before.current,current)),durationComparison:{beforeDays:previousDays,afterDays:projectedDays,deltaDays:previousDays===null?null:projectedDays-previousDays,scope:'基于连线估时的计划工期。实际日期及资源日历以项目回读为准。'}};
 }
 const impactPreview=e.mode==='preview'&&before&&(progressEdit||op.startsWith('edge.')||op.startsWith('node.')||
  ['plan.batch','plan.replace','plan.restoreSnapshot','schedule.updateInputs','graph.simplify','task.merge','task.split'].includes(op)||
  op==='plan.update'&&(current.start!==before.current.start||current.deadline!==before.current.deadline));
 if(e.mode==='preview')return {data:{...(op==='plan.create'?{plannedTargetId:id}:{}),before:before?.current||null,after:['plan.delete','plan.archive'].includes(op)?null:current,revision:before?.revision,operation:op,rollback:'not_guaranteed',...(flowCheck?{flowCheck}:{}),changes:changes||planDiff(before?.current,current),
  ...(impactPreview?{collateralImpact:planImpact(before,current)}:{}),
  ...(op==='plan.batch'?{permission:planBatchPermission(session,before,t,id)}:op==='plan.create'?{
   permission:{...permission('direct','plan.create.draft_only','本操作仅创建草稿，不提交审核；网站仍会校验当前账号及编号。'),targetId:id}
  }:{}),
  ...(op==='review.submit'?{notice:'提交并自动审核：使用本次账号提交已保存的计划。是否通过以官网回读为准。'}:{}),
  validation:{localStructure:'passed',website:{actor:session.actor,permission:'checked_by_read_only_preconditions_not_server_save',write:'not_attempted',reviewStatus:before?.review?.status??null,
   notice:op==='plan.create'?'只检查当前可见计划编号；最终是否允许创建由服务器决定。仅保存新图，不提交审核。':
    ['approved','submitted'].includes(before?.review?.status)&&!op.startsWith('review.')?'当前计划待审核或已审核。网站可能限制保存或改变审核状态；不会自动送审。登记完成日期仍要求固定稿及审核通过。':'本地校验通过不代表网站获准写入。'}}},serverVerified:false};
 if(before&&(['plan.batch',...batchOperations].includes(op))&&equivalent(before.current,current))return {targetId:id,beforeVersion:before.revision,afterVersion:before.revision,data:before,serverVerified:true,noChange:true,...(flowCheck?{flowCheck}:{})};
 if(e.execution?.backup&&before){if(!this.options.saveSnapshot)fail('UNSUPPORTED_BY_SITE','快照存储不可用，未写入');backupId=e.requestId+':'+s.id;await this.options.saveSnapshot(backupId,{actor:session.actor,targetId:before.id||id,record:before,createdAt:new Date().toISOString()});}
 const operation=await operationId(e.requestId,s.id);let body={baseRevision:before?.revision,current,operation};
 if(path==='/api/plans')body={id,current,...(op==='plan.copy'?{copySourceId:before.id}:{})};
 else if(['plan.archive','plan.delete','plan.restore','review.submit','review.approve','review.reject','history.restore'].includes(op)){path+={'plan.archive':'/trash','plan.delete':'/trash','plan.restore':'/undelete','review.submit':'/submit','review.approve':'/review','review.reject':'/review','history.restore':'/restore'}[op];body={baseRevision:before.revision,operation};if(op.startsWith('review.')&&op!=='review.submit'){body.decision=op.split('.')[1];body.note=p.note||'';if(body.decision==='reject')assert(body.note.trim(),'退回需要 note');}if(op==='history.restore'){assert(Number.isInteger(p.targetRevision),'targetRevision 必须整数');body.targetRevision=p.targetRevision;}}
 else path+=canManage&&['plan.batch','plan.replace','plan.restoreSnapshot','task.split','node.reorder','node.batchUpdate','node.renumber'].includes(op)?'/import':'/change';
 await this.options.onPhase?.('submitting');
 if(progressEdit)await verifyProgressAccount(this.request,session);
 await this.options.beforeSubmit?.();
 trace.id=id;trace.submitted=true;const written=await this.request(path,'POST',body);
 if(progressEdit)trace.progressReadback=true;
 if(op==='plan.archive'||op==='plan.delete'){const trash=await this.request('/api/trash');if(!trash.some(x=>x.id===id))fail('SERVER_NOT_CONFIRMED','垃圾桶回读未找到目标');return {targetId:id,serverVerified:true,...(backupId?{backupId}:{}),data:{recoverable:true}};}
 await this.options.onPhase?.('verifying');
 if(progressEdit)await verifyProgressAccount(this.request,session);
 const after=await this.request('/api/plans/'+encodeURIComponent(id));
 if(!after||!written||after.revision!==written.revision||progressEdit&&!Number.isSafeInteger(after.revision))fail('SERVER_NOT_CONFIRMED','回读版本不一致');
 if(progressEdit){
  await verifyProgressAccount(this.request,session);
  if(after.id!==id||(Object.hasOwn(written,'id')&&written.id!==id)||after.revision!==before.revision+1)
   fail('SERVER_NOT_CONFIRMED','登记回执与目标计划或紧接的版本不匹配，请核对原回执，不要重提');
  if(!equivalent(after.review,before.review)||!equivalent(after.projectGroupId,before.projectGroupId)||!equivalent(after.collaborators,before.collaborators))
   fail('SERVER_NOT_CONFIRMED','登记后审核、分组或协作状态已变化，请核对原回执，不要重提');
 }
 if(op==='review.submit'&&!['approved','submitted'].includes(after.review?.status))fail('SERVER_NOT_CONFIRMED','提交后未能核实官网审核状态');
 let verification;
 if(path.endsWith('/change')||path==='/api/plans'||path.endsWith('/import'))verification=verifySaved(current,after.current,{strictFields:progressEdit,strictLayout:['node.renumber','plan.replace','plan.restoreSnapshot'].includes(op)||op==='plan.batch'&&p.changes.some(c=>c.op==='node.renumber')});
 return {targetId:id,serverVerified:true,websiteState:websiteState(after),...(flowCheck?{flowCheck}:{}),...(backupId?{backupId}:{}),...(changes?{changes}:{}),...(verification?{verification}:{}),
  ...(progressEdit?{derivedChanges:{forecastDate:forecastDelta(before.forecastDate,after.forecastDate)}}:{}),beforeVersion:before?.revision,afterVersion:after.revision,data:after};
 }
}
