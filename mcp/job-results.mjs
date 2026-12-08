// Slice the serialized value so callers can reconstruct arbitrary JSON without losing fields.
export function resultView(job, args) {
  const {command, approval, bridgeId, ...publicJob} = job;
  const {path, offset, limit} = args;
  if (job.status !== 'completed') return publicJob;
  if (path === undefined && offset === undefined && limit === undefined) {
    const step = job.result?.steps?.[0];
    if (!job.overview || step?.status !== 'success' || !step.data) return publicJob;
    const {target, tabId, complete, warnings, permissions, status, plan} = step.data;
    return {...publicJob, result:{status:job.result.status, target, tabId, complete, warnings,
      permissions, reviewStatus:status?.review?.status, title:plan?.current?.title,
      nodes:plan?.current?.nodes?.length, edges:plan?.current?.edges?.length,
      fields:Object.keys(step.data), detailPath:['steps','0','data']}};
  }
  if (path !== undefined && (!Array.isArray(path) || !path.every(key => typeof key === 'string')))
    throw Error('path 必须是相对 result 的字段名数组。');
  let value = job.result;
  for (const key of path || []) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
      throw Error('回执字段不存在。');
    value = value[key];
  }
  const serialized = JSON.stringify(value);
  const start = offset ?? 0;
  const length = limit ?? 8000;
  if (!Number.isSafeInteger(start) || start < 0 || start > serialized.length ||
      !Number.isSafeInteger(length) || length < 1 || length > 16000)
    throw Error('分页范围无效，limit 须在 1 至 16000 之间。');
  const end = Math.min(serialized.length, start + length);
  return {id:job.id, kind:job.kind, status:job.status, path:path || [], offset:start, total:serialized.length,
    nextOffset:end < serialized.length ? end : null, jsonText:serialized.slice(start,end)};
}

export function makeRoom(jobs, now) {
  if (jobs.size < 1000) return;
  // Never evict an execution receipt or a live preview on behalf of a new job.
  for (const [id, job] of jobs) {
    if (job.status === 'completed' && ['status','read','login'].includes(job.kind) &&
        now - job.createdAt > 300000) {
      jobs.delete(id);
      return;
    }
  }
  throw Error('任务缓存已满，请先核对已有请求。');
}

// The browser scheduler only needs the stored command and the preview's decision
// inputs. The complete user-visible preview remains available by its original ID.
export function previewViews(jobs,ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>30||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!id||id.length>120))
    throw Error('需要 1 至 30 个不同的预览编号');
  return ids.map(id=>{
    const job=jobs.get(id),preview=job?.result;
    if(job?.kind!=='preview'||job.status!=='completed'||preview?.previewJobId!==id||preview.result?.status!=='success'||preview.command?.steps?.length!==1)
      return {id,status:'unavailable'};
    const {op,params,target}=preview.command.steps[0],data=preview.result.steps?.[0]?.data;
    const selected=Object.fromEntries(['taskId','planId','action','kind','targetId','number','projectId'].filter(k=>Object.hasOwn(params??{},k)).map(k=>[k,params[k]]));
    // Keep the projection in sync with direct() and conflictKeys(). Never infer permission.
    if(params?.direct!==undefined)selected.direct=params.direct;
    if(params?.payload)selected.payload={projectId:params.payload.projectId,referenceNumber:params.payload.referenceNumber};
    if(params?.before)selected.before={projectId:params.before.projectId,projectPlanId:params.before.projectPlanId,planId:params.before.planId,nodeSelectionNeedsReview:params.before.nodeSelectionNeedsReview};
    const before=data?.before,proof=data?.permission,website=data?.validation?.website;
    const decision={permission:proof?{decision:proof.decision}:undefined,expectedStatus:data?.expectedStatus};
    if(op==='plan.create')Object.assign(decision,{
      permission:proof?{decision:proof.decision,basis:proof.basis,writeAttempted:proof.writeAttempted,targetId:proof.targetId}:undefined,
      operation:data?.operation,plannedTargetId:data?.plannedTargetId,flowCheck:{canSubmit:data?.flowCheck?.canSubmit},
      validation:{localStructure:data?.validation?.localStructure,website:{write:website?.write}}
    });
    if(op==='plan.batch'){
      // Preserve every scalar checked by direct(), but never copy the graph or names.
      const sameOwner=typeof website?.actor==='string'&&website.actor.length>0&&website.actor===before?.planOwner;
      Object.assign(decision,{permission:proof?{decision:proof.decision,basis:proof.basis,writeAttempted:proof.writeAttempted,
        targetId:proof.targetId,revision:proof.revision,reviewStatus:proof.reviewStatus}:undefined,
        operation:data?.operation,revision:data?.revision,before:{planOwner:sameOwner?'matched':undefined},
        flowCheck:{canSubmit:data?.flowCheck?.canSubmit},validation:{localStructure:data?.validation?.localStructure,
          website:{actor:sameOwner?'matched':undefined,write:website?.write,reviewStatus:website?.reviewStatus}}});
    }
    if(op==='records.review'&&before)decision.before={target_id:before.target_id,targetId:before.targetId,kind:before.kind,payload:{planId:before.payload?.planId,projectId:before.payload?.projectId}};
    return {id,status:'completed',preview:{previewJobId:id,command:{requestId:preview.command.requestId,steps:[{op,target:target&&{id:target.id,
      ...(op==='plan.batch'?{version:target.version}:{})},params:selected}]},result:{status:'success',steps:[{data:decision}]}}};
  });
}
