import {randomUUID} from 'node:crypto';
import {call,observeReceipt} from './common.mjs';
const scopedOp='plan.scopedUpdate';
export function direct(preview) {
  const step=preview?.command?.steps?.[0], data=preview?.result?.steps?.[0]?.data;
  if(preview?.result?.status!=='success'||preview.command?.steps?.length!==1||!step)return false;
  if(step.op==='plan.create'){
    const proof=data?.permission;
    return proof?.decision==='direct'&&proof.basis==='plan.create.draft_only'&&proof.writeAttempted===false&&
      typeof proof.targetId==='string'&&proof.targetId.length>0&&proof.targetId===data.plannedTargetId&&
      data.operation===step.op&&data.validation?.localStructure==='passed'&&
      data.validation?.website?.write==='not_attempted'&&data.flowCheck?.canSubmit===true;
  }
  if(step.op==='plan.batch'){
    const proof=data?.permission, target=step.target, website=data?.validation?.website;
    return proof?.decision==='direct'&&proof.basis==='plan.batch.owner_import'&&proof.writeAttempted===false&&
      typeof target?.id==='string'&&target.id.length>0&&proof.targetId===target.id&&Number.isInteger(target.version)&&
      proof.revision===target.version&&data.revision===target.version&&data.operation===step.op&&
      data.validation?.localStructure==='passed'&&data.flowCheck?.canSubmit===true&&website?.write==='not_attempted'&&
      Boolean(website.actor)&&website.actor===data.before?.planOwner&&proof.reviewStatus===website.reviewStatus&&
      ['draft','modified','rejected'].includes(proof.reviewStatus);
  }
  if(data?.permission)return data.permission.decision==='direct';
  if(step.op==='records.linkNode')return data?.expectedStatus==='已保存' && step.params?.before?.nodeSelectionNeedsReview===false;
  return step.op==='records.submit'&&step.params?.direct===true&&data?.expectedStatus==='approved';
}
export function writeStatus(result){
  const steps=result?.steps;
  if(result?.outcome==='not_executed'||Array.isArray(steps)&&steps.some(s=>s.outcome==='not_executed')&&steps.every(s=>s.outcome==='not_executed'||s.status==='skipped'))return 'not_executed';
  if(!Array.isArray(steps)||!steps.length||steps.some(s=>s.outcome==='unconfirmed'))return 'unconfirmed';
  if(result.status!=='success')return ['partial_success','partial_undo','partial_redo','partially_executed'].includes(result.status)?result.status:'unconfirmed';
 if(steps.some(s=>s.status!=='success'||s.serverVerified!==true))return 'unconfirmed';
 if(steps.length===1&&steps[0].data?.scopedPlanUpdate===true){
  const status=steps[0].data.status;
  return ['success','pending','stopped','not_executed'].includes(status)?status:'unconfirmed';
 }
  if(steps.every(s=>s.noChange===true))return 'no_change';
  return steps.some(s=>s.data?.status==='pending'||s.data?.record?.status==='pending'||s.websiteState?.reviewStatus==='submitted')?'pending':'success';
}
export async function loadPreview(cfg,id,deadline,invoke=call){
  const entry=await invoke(cfg,'xutu_result',{jobId:id},deadline===undefined?undefined:Math.max(1,deadline-Date.now()));
  if(entry.status!=='completed'||entry.result?.previewJobId!==id)throw Error('预览尚未成功');
  return entry.result;
}
export async function loadPreviewBatch(cfg,ids,deadline,invoke=call){
  try{
    return await invoke(cfg,'xutu_preview_views',{previewJobIds:ids},Math.max(1,deadline-Date.now()));
  }catch(error){
    // A newly updated MCP worker may encounter an older, still-open account window.
    // Fallback only on the explicit unsupported tool response; never fallback on writes.
    if(error.code!=='MCP_TOOL_REJECTED'||error.message!=='未知工具')throw error;
    const rows=[];
    for(const id of ids){
      if(Date.now()>=deadline){rows.push({id,status:'not_started'});continue;}
      try{rows.push({id,status:'completed',preview:await loadPreview(cfg,id,deadline,invoke)});}
      catch(error){rows.push({id,status:'unavailable',reason:error.message});}
    }
    return rows;
  }
}
export async function executePreview(cfg,preview,{approval,allowReview=false,allowUnclassified=false,deadline=Date.now()+8500,invoke=call,executionId=randomUUID(),wait=false}={}){
  const id=preview.previewJobId,requestId=preview.command?.requestId;
  const base={preview:id,requestId};
  if(preview?.result?.steps?.[0]?.data?.permission?.decision==='denied')return {...base,status:'skipped',reason:'网站预览显示当前账号无此权限；未发送执行'};
  const op=preview?.command?.steps?.[0]?.op,decision=preview?.result?.steps?.[0]?.data?.permission?.decision;
  const review=op?.startsWith('review.')||op===scopedOp||op==='records.changeCompletion'||op==='records.review'||op==='records.submit'&&preview.command.steps[0].params?.direct!==true||decision==='review';
  if(preview?.result?.status!=='success'||preview?.command?.steps?.length!==1)return {...base,status:'skipped',reason:'预览未成功或目标不唯一；未发送执行'};
  if((op===scopedOp&&!allowReview)||(!direct(preview)&&!(review?allowReview:allowReview||allowUnclassified)))return {...base,status:'skipped',reason:op===scopedOp?'必须展示整条依赖链并一次确认，再用 allowReview:true 执行同一预览；不自动扩大范围。':op==='review.submit'?'这项是「提交并自动审核」，不是直存；本次明确确认后用 allowReview:true 执行同一预览':
    review?'这项属于审核流程；明确确认该动作后，用 allowReview:true 执行同一预览。':'无法预判保存方式；仅在用户已明确接受可能审核时，用 allowUnclassified:true 执行同一预览。不送审时勿用。'};
  if(Date.now()>=deadline)return {...base,status:'not_started',reason:'本次等待预算已用完，未发送此执行请求'};
  let jobId=executionId,ticketStatus;
  try{
    const ticket=await invoke(cfg,'xutu_execute',{previewJobId:id,approval,jobId},Math.max(1,deadline-Date.now()));
    jobId=ticket.jobId;ticketStatus=ticket.status;
  }catch(error){
    if(error.code==='MCP_TOOL_REJECTED')return {...base,status:'interrupted',reason:error.message};
    return {...base,jobId,status:'receipt_unavailable',reason:error.message,next:'查询原 jobId 或 requestId；不要重新提交'};
  }
  const actual=await observeReceipt(cfg,jobId,deadline,invoke,wait);
  if(actual.status==='completed'){
    const status=writeStatus(actual.result);
    if(status==='not_executed'&&(actual.result?.code==='PREVIEW_EXPIRED'||actual.result?.steps?.some(s=>s.code==='PREVIEW_EXPIRED')))
      return {...base,jobId,status,result:actual.result,code:'PREVIEW_EXPIRED',next:'已确认本项未写入；只重新读取并预览这一项，不重放原批。'};
    return {...base,jobId,status,result:actual.result,...(status==='unconfirmed'?{next:'查询原 requestId 及网站现状，不要重新提交'}:{})};
  }
  return {...base,jobId,status:actual.status==='receipt_unavailable'&&ticketStatus?ticketStatus:actual.status,reason:actual.reason,next:'用本账号和原 jobId 查询回执，不要重新提交'};
}
export async function batch(cfg,args) {
  const {previewJobIds,approval,allowReview=false}=args;
  if(!Array.isArray(previewJobIds)||!previewJobIds.length||previewJobIds.length>30||new Set(previewJobIds).size!==previewJobIds.length||typeof approval!=='string'||!approval.trim()||typeof allowReview!=='boolean')throw Error('需要一组不同的预览编号和本次用户确认原文');
  const results=[];
  const deadline=Date.now()+8500;
  for(const id of previewJobIds){
    try{
      const result=await executePreview(cfg,await loadPreview(cfg,id,deadline),{approval,allowReview,deadline});
      results.push(result);
      if(!['success','skipped'].includes(result.status))break;
    }catch(e){results.push({preview:id,status:'interrupted',reason:e.message});break;}
  }
  return {results,unprocessed:previewJobIds.slice(results.length)};
}
export const batchTool={name:'mdy_execute_batch',description:'一次确认多条已展示的预览，按顺序执行、读回每条回执。默认仅执行已证明直存的操作。任何需送审的操作必须另经用户明确授权。执行后使用 对应模块独立核对业务结果。',inputSchema:{type:'object',properties:{previewJobIds:{type:'array',items:{type:'string'},minItems:1,maxItems:30},approval:{type:'string'},allowReview:{type:'boolean',default:false}},required:['previewJobIds','approval'],additionalProperties:false}};
