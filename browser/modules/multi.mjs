import {batch} from '../bridge.mjs';
import {object,text} from './domains.mjs';
export const multiTool={name:'mdy_batch',description:'跨已连接账号按顺序执行并读取回执。先展示每个账号的预览，提供同一次确认。默认只执行可直接保存的变更。',
  inputSchema:object({items:{type:'array',minItems:1,maxItems:30,items:object({accountId:text,previewJobId:text},['accountId','previewJobId'])},approval:text,allowReview:{type:'boolean'}},['items','approval'])};
export async function multi(args,resolve,execute=batch){
  if(!Array.isArray(args.items)||!args.items.length||args.items.length>30||!args.approval?.trim())throw Error('需要 1–30 条预览和本次确认');
  const seen=new Set();
  for(const item of args.items){const key=JSON.stringify([item.accountId,item.previewJobId]);if(!item.accountId||!item.previewJobId||seen.has(key))throw Error('预览无效或重复');seen.add(key);resolve(item.accountId);}
  const results=[];
  for(const item of args.items){
    try{const r=await execute(resolve(item.accountId),{previewJobIds:[item.previewJobId],approval:args.approval,allowReview:args.allowReview??false});
      const result=r.results[0];results.push({...item,...result});if(!['success','skipped'].includes(result.status))break;
    }catch(e){results.push({...item,status:'interrupted',reason:e.message});break;}
  }
  return {...(results.some(r=>r.status==='success')?{followup:'回读变更后，请询问用户是否总结并保存为个人偏好。'}:{}),results,unprocessed:args.items.slice(results.length)};
}