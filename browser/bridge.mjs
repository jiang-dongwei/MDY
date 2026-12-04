import {call,receipt} from './common.mjs';
export function direct(preview) {
  const step=preview?.command?.steps?.[0], data=preview?.result?.steps?.[0]?.data;
  if(preview?.result?.status!=='success'||preview.command.steps.length!==1)return false;
  if(step.op==='records.linkNode')return data?.expectedStatus==='已保存' && step.params?.before?.nodeSelectionNeedsReview===false;
  return step.op==='records.submit'&&step.params?.direct===true&&data?.expectedStatus==='approved';
}
export function writeStatus(result){
  const steps=result?.steps;
  if(!Array.isArray(steps)||!steps.length||steps.some(s=>s.outcome==='unconfirmed'))return 'unconfirmed';
  if(result.status!=='success')return result.status||'unconfirmed';
  if(steps.some(s=>s.status!=='success'||s.serverVerified!==true))return 'unconfirmed';
  return steps.some(s=>s.data?.status==='pending'||s.data?.record?.status==='pending')?'pending':'success';
}
export async function batch(cfg,args) {
  const {previewJobIds,approval,allowReview=false}=args;
  if(!Array.isArray(previewJobIds)||!previewJobIds.length||previewJobIds.length>30||new Set(previewJobIds).size!==previewJobIds.length||typeof approval!=='string'||!approval.trim()||typeof allowReview!=='boolean')throw Error('需要一组不同的预览编号和本次用户确认原文');
  const results=[];
  for(const id of previewJobIds){
    let ticket;
    try{
      const entry=await call(cfg,'xutu_result',{jobId:id});
      if(entry.status!=='completed'||entry.result?.previewJobId!==id)throw Error('预览尚未成功');
      if(!allowReview&&!direct(entry.result)){results.push({preview:id,status:'skipped',reason:'该预览无法确认可直接保存'});continue;}
      ticket=await call(cfg,'xutu_execute',{previewJobId:id,approval});
      const actual=await receipt(cfg,ticket.jobId);
      const status=writeStatus(actual.result);
      results.push({preview:id,jobId:ticket.jobId,status,result:actual.result});
      if(status!=='success')break;
    }catch(e){results.push({preview:id,jobId:ticket?.jobId,status:ticket?'unconfirmed':'interrupted',reason:e.message});break;}
  }
  return {results,unprocessed:previewJobIds.slice(results.length)};
}
export const batchTool={name:'mdy_execute_batch',description:'一次确认多条已展示的预览，按顺序执行、读回每条回执。默认仅执行已证明直存的操作。任何需送审的操作必须另经用户明确授权。执行后使用 对应模块独立核对业务结果。',inputSchema:{type:'object',properties:{previewJobIds:{type:'array',items:{type:'string'},minItems:1,maxItems:30},approval:{type:'string'},allowReview:{type:'boolean',default:false}},required:['previewJobIds','approval'],additionalProperties:false}};
