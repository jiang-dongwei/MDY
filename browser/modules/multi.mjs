import {randomUUID} from 'node:crypto';
import {loadPreview,executePreview} from '../bridge.mjs';
import {object,text} from './domains.mjs';

const parallelism=3,budgetMs=8500;
export const multiTool={name:'mdy_batch',description:'并行执行已确认的独立预览（最多三个账号同时），同一目标按顺序。默认仅直存。逐条返回状态、原 jobId 或 requestId；未确认时不重发。',
  inputSchema:object({items:{type:'array',minItems:1,maxItems:30,items:object({accountId:text,previewJobId:text},['accountId','previewJobId'])},approval:text,allowReview:{type:'boolean'}},['items','approval'])};

// Use authoritative IDs in the stored preview, never a caller-provided scheduling key.
// Node links also read the plan's node definitions; project/task links can change that basis.
export function conflictKeys(preview){
  const step=preview?.command?.steps?.[0];
  if(!step)return ['*'];
  const p=step.params??{},keys=[];
  const add=(kind,id)=>{if(typeof id==='string'&&id)keys.push(`${kind}:${id}`);};
  add('plan',step.target?.id);
  add('plan',p.planId);
  switch(step.op){
    case 'records.linkNode':add('task',p.taskId);add('project',p.before?.projectId);break;
    case 'records.submit':
      if(p.action==='create'){add(p.kind==='task'?'project':'project-number',p.payload?.projectId??p.payload?.referenceNumber);break;}
      add(p.kind,p.targetId);
      if(p.kind==='task'){add('project',p.before?.projectId);add('project',p.payload?.projectId);add('plan',p.before?.projectPlanId);}
      break;
    case 'records.link':add(p.kind,p.targetId);add('plan',p.before?.planId);add('project',p.before?.projectId);break;
    case 'records.review': {
      const row=preview.result?.steps?.[0]?.data?.before;
      const target=row?.target_id??row?.targetId;
      if(!target||!['project','task'].includes(row.kind))return ['*'];
      add(row.kind,target);add('plan',row.payload?.planId);add('project',row.payload?.projectId);break;
    }
    case 'records.submitProjectStage':case 'records.excludeProjectCheck':add('project',p.projectId);break;
    case 'plan.create':case 'plan.copy':add('plan-number',p.number);break;
    case 'records.claimNumber':add('number-claim',p.kind);break;
  }
  return keys.length?[...new Set(keys)]:['*'];
}
const clashes=(left,right)=>left.includes('*')||right.includes('*')||left.some(key=>right.includes(key));
const uncertain=new Set(['queued','dispatched','receipt_unavailable','unconfirmed','partially_executed','partial_success']);

export async function multi(args,resolve,{check=async()=>{},load=loadPreview,execute=executePreview,ms=budgetMs,ledger}={}){
  if(!Array.isArray(args.items)||!args.items.length||args.items.length>30||typeof args.approval!=='string'||!args.approval.trim()||
    (args.allowReview!==undefined&&typeof args.allowReview!=='boolean'))throw Error('需要 1 至 30 条预览和本次确认');
  const seen=new Set(),accounts=new Map();
  for(const item of args.items){
    const key=JSON.stringify([item?.accountId,item?.previewJobId]);
    if(typeof item?.accountId!=='string'||!item.accountId||typeof item.previewJobId!=='string'||!item.previewJobId||seen.has(key))throw Error('预览无效或重复');
    seen.add(key);
    if(!accounts.has(item.accountId)){
      try{accounts.set(item.accountId,{cfg:resolve(item.accountId)});}
      catch(error){if(error.code!=='ENOENT')throw error;accounts.set(item.accountId,{error});}
    }
  }
  const deadline=Date.now()+ms;
  const rows=args.items.map(item=>({item}));
  const accountJobs=[...accounts];
  await Promise.all(Array.from({length:Math.min(parallelism,accountJobs.length)},async()=>{
    for(let job;(job=accountJobs.shift());){
      const [accountId,{cfg,error}]=job,items=rows.filter(row=>row.item.accountId===accountId);
      try{if(error)throw Error('账号窗口未连通');await check(cfg,accountId,deadline);}
      catch(error){for(const row of items)row.result={status:'interrupted',reason:error.message};continue;}
      for(const row of items){
        if(Date.now()>=deadline){row.result={status:'not_started',reason:'本次等待预算已用完'};continue;}
        try{row.preview=await load(cfg,row.item.previewJobId,deadline);row.keys=conflictKeys(row.preview);}
        catch(error){row.result={status:'interrupted',reason:error.message};}
      }
    }
  }));
  const active=new Map();
  while(true){
    const waiting=rows.filter(row=>!row.result&&!active.has(row));
    for(const row of waiting){
      const predecessor=rows.slice(0,rows.indexOf(row)).find(other=>other.keys&&(
        (clashes(other.keys,row.keys)&&(uncertain.has(other.result?.status)||other.result?.status==='pending'||other.result?.status==='blocked'))||
        (other.item.accountId===row.item.accountId&&uncertain.has(other.result?.status))));
      if(predecessor){row.result={status:'blocked',blockedBy:predecessor.item,reason:'先核对前一项的回执或审核状态，再重新读取和预览'};continue;}
      if(Date.now()>=deadline){row.result={status:'not_started',reason:'本次等待预算已用完'};continue;}
      if(active.size>=parallelism||[...active.keys()].some(other=>other.item.accountId===row.item.accountId||clashes(other.keys,row.keys)))continue;
      if(rows.slice(0,rows.indexOf(row)).some(other=>!other.result&&other.keys&&(other.item.accountId===row.item.accountId||clashes(other.keys,row.keys))))continue;
      const {cfg}=accounts.get(row.item.accountId);
      const executionId=randomUUID(),accountId=row.item.accountId,requestId=row.preview.command?.requestId;
      const useLedger=row.preview.command?.steps?.[0]?.op==='history.resolvePending'?null:ledger;
      active.set(row,Promise.resolve().then(async()=>{
        try{resolve(accountId);}catch(error){return {status:'not_started',reason:error.message};}
        let blocked;
        try{blocked=useLedger?.reserve({accountId,jobId:executionId,requestId,keys:row.keys});}
        catch(error){return {status:'not_started',reason:error.message};}
        if(blocked)return {status:'blocked',...(blocked.accountId===accountId?{blockedBy:{jobId:blocked.jobId,requestId:blocked.requestId}}:{}),reason:'此目标或账号还有未核对的工作区写入；未发送本项'};
        const result=await execute(cfg,row.preview,{approval:args.approval,allowReview:args.allowReview??false,deadline,executionId});
        if(useLedger){
          try{
            if(['success','skipped','not_started','not_executed','interrupted','pending'].includes(result.status))useLedger.release(accountId,executionId);
            else if(result.jobId&&result.jobId!==executionId){useLedger.swap(accountId,executionId,result.jobId);}
          }catch(error){return {...result,coordinationWarning:error.message};}
        }
        return result;
      })
        .then(result=>{row.result=result;},error=>{row.result={status:'unconfirmed',requestId:row.preview.command?.requestId,reason:error.message};})
        .finally(()=>active.delete(row)));
    }
    if(!active.size)break;
    await Promise.race(active.values());
  }
  const results=rows.map(({item,result})=>({...item,...result}));
  return {...(results.some(r=>r.status==='success')?{followup:'回读变更后，请询问用户是否总结并保存为个人偏好。'}:{}),
    results,unprocessed:rows.filter(({result})=>['blocked','not_started'].includes(result?.status)).map(({item})=>item)};
}