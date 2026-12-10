import {randomUUID} from 'node:crypto';
import {loadPreview,executePreview,writeStatus} from '../bridge.mjs';
import {object,text} from './domains.mjs';
import {equivalent} from '../../extension/core.js';
import {call} from '../common.mjs';

const parallelism=3,budgetMs=8500;
const identityFields={accountId:text,previewJobId:text};
const identityRequired=['accountId','previewJobId'];
const receiptRef=object({accountId:text,jobId:text,requestId:text,require:{enum:['settled','applied']}},['accountId','jobId','requestId','require']);
export const multiTool={name:'mdy_batch',description:'一次确认后按账号批量处理已展示的预览。同一账号和同一目标严格保序，最多三个独立账号同时。dependsOn 仅引用本批前面的预览；依赖未生效则未派发。默认仅执行已证实可直存项；送审另行确认。保留原 jobId/requestId，不重发。',
  inputSchema:object({items:{type:'array',minItems:1,maxItems:30,items:object({...identityFields,afterReceipts:{type:'array',maxItems:30,items:receiptRef},dependsOn:{type:'array',maxItems:29,items:object(identityFields,identityRequired)}},identityRequired)},approval:text,allowReview:{type:'boolean'},allowUnclassified:{type:'boolean',description:'仅在本次明确接受无法预判的保存方式（可能待审）时启用；不授权明确的送审或审核动作。'}},['items','approval'])};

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
    case 'records.changeCompletion':case 'records.associateEngineeringResult':case 'records.completeWithEngineering':add('task',p.taskId);add('project',p.projectId);break;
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
    case 'records.submitProjectStage':case 'records.excludeProjectCheck':case 'records.setProjectTaskType':add('project',p.projectId);break;
    case 'plan.create':case 'plan.copy':add('plan-number',p.number);break;
    case 'records.claimNumber':add('number-claim',p.kind);break;
  }
  return keys.length?[...new Set(keys)]:['*'];
}
const clashes=(left,right)=>left.includes('*')||right.includes('*')||left.some(key=>right.includes(key));
const uncertain=new Set(['queued','dispatched','receipt_unavailable','unconfirmed','partially_executed','partial_success','partial_undo','partial_redo']);
const targetBlocked=new Set([...uncertain,'pending','stopped','blocked','not_executed','interrupted','skipped']);
const itemKey=item=>JSON.stringify([item?.accountId,item?.previewJobId]);
const dependencyMet=status=>['success','no_change'].includes(status);

export async function multi(args,resolve,{check=async()=>{},load=loadPreview,loadBatch,execute=executePreview,ms=budgetMs,ledger,readReceipt=call,reconcile}={}){
  if(!Array.isArray(args.items)||!args.items.length||args.items.length>30||typeof args.approval!=='string'||!args.approval.trim()||
    (args.allowReview!==undefined&&typeof args.allowReview!=='boolean')||(args.allowUnclassified!==undefined&&typeof args.allowUnclassified!=='boolean'))throw Error('需要 1 至 30 条预览和本次确认');
  const seen=new Map(),accounts=new Map(),rows=[];
  for(const item of args.items){
    const key=itemKey(item);
    if(typeof item?.accountId!=='string'||!item.accountId||typeof item.previewJobId!=='string'||!item.previewJobId||item.previewJobId.length>120||seen.has(key))throw Error('预览无效或重复');
    const refs=item.dependsOn===undefined?[]:item.dependsOn;
    if(!Array.isArray(refs)||refs.length>29)throw Error('依赖必须引用本批较早的预览');
    const keys=refs.map(itemKey);
    if(new Set(keys).size!==keys.length||keys.some(dep=>!seen.has(dep)))throw Error('依赖必须引用本批较早的不同预览');
    const guards=item.afterReceipts??[];
    if(!Array.isArray(guards)||guards.length>30||guards.some(g=>!g||!['settled','applied'].includes(g.require)||['accountId','jobId','requestId'].some(k=>typeof g[k]!=='string'||!g[k]||g[k].length>160)))throw Error('续跑需要原账号和完整回执编号');
    const row={item:{accountId:item.accountId,previewJobId:item.previewJobId},guards,dependencies:keys.map(dep=>seen.get(dep))};
    seen.set(key,row);rows.push(row);
    if(!accounts.has(item.accountId)){
      try{accounts.set(item.accountId,{cfg:resolve(item.accountId)});}
      catch(error){if(error.code!=='ENOENT')throw error;accounts.set(item.accountId,{error});}
    }
  }
  const deadline=Date.now()+ms;
  const guardReads=new Map();
  async function priorStatus(g){
    const key=JSON.stringify([g.accountId,g.jobId,g.requestId]);
    if(!guardReads.has(key))guardReads.set(key,(async()=>{
      try{
        const cfg=resolve(g.accountId);await check(cfg,g.accountId,deadline);
        if(Date.now()>=deadline)return;
        const receipt=await readReceipt(cfg,'xutu_result',{jobId:g.jobId},Math.max(1,deadline-Date.now()));
        if(receipt.id!==g.jobId||receipt.kind!=='execute'||receipt.status!=='completed')return;
        const status=writeStatus(receipt.result);
        if(receipt.result?.requestId!==g.requestId&&(receipt.result?.requestId||status!=='not_executed'))return;
        return status;
      }catch{return;}
    })());
    return guardReads.get(key);
  }
  await Promise.all(rows.map(async row=>{
    for(const g of row.guards){const status=await priorStatus(g);
      if(!dependencyMet(status)&&!(g.require==='settled'&&status==='not_executed')){
        row.result={status:'blocked',blockKind:status==='not_executed'?'dependency_failed':'receipt_required',reason:'原账号回执未满足续跑条件；本项未派发'};break;
      }
    }
  }));
  const accountJobs=[...accounts];
  await Promise.all(Array.from({length:Math.min(parallelism,accountJobs.length)},async()=>{
    for(let job;(job=accountJobs.shift());){
      const [accountId,{cfg,error}]=job,items=rows.filter(row=>row.item.accountId===accountId&&!row.result);if(!items.length)continue;
      try{if(error)throw Error('账号窗口未连通');await check(cfg,accountId,deadline);}
      catch(error){for(const row of items)row.result={status:'interrupted',reason:error.message};continue;}
      if(loadBatch&&Date.now()<deadline){
        try{
          const found=await loadBatch(cfg,items.map(row=>row.item.previewJobId),deadline);
          for(const row of items){
            const id=row.item.previewJobId,match=found.find(p=>p.id===id);
            if(match?.status==='completed'&&match.preview?.previewJobId===id){row.preview=match.preview;row.keys=conflictKeys(row.preview);}
            else row.result={status:match?.status==='not_started'?'not_started':'interrupted',reason:match?.reason||'预览尚未成功或已找不到；请重新核对'};
          }
        }catch(error){for(const row of items)row.result={status:'interrupted',reason:error.message};}
        continue;
      }
      for(const row of items){
        if(Date.now()>=deadline){row.result={status:'not_started',reason:'本次等待预算已用完'};continue;}
        try{row.preview=await load(cfg,row.item.previewJobId,deadline);row.keys=conflictKeys(row.preview);}
        catch(error){row.result={status:'interrupted',reason:error.message};}
      }
    }
  }));
  const active=new Map(), checkedBlockers=new Map();
  while(true){
    const waiting=rows.filter(row=>!row.result&&!active.has(row));
    for(const row of waiting){
      const dependency=row.dependencies.find(other=>other.result&&!dependencyMet(other.result.status));
      if(dependency){row.result={status:'blocked',blockKind:'dependency',blockedBy:dependency.item,reason:'批内前置事项尚未证实生效；未发送本项'};continue;}
      const predecessor=rows.slice(0,rows.indexOf(row)).find(other=>other.keys&&(
        (clashes(other.keys,row.keys)&&targetBlocked.has(other.result?.status))||
        (other.item.accountId===row.item.accountId&&uncertain.has(other.result?.status))));
      if(predecessor){row.result={status:'blocked',blockKind:'ordering',blockedBy:predecessor.item,reason:'先核对前一项的回执或审核状态，再重新读取和预览'};continue;}
      if(Date.now()>=deadline){row.result={status:'not_started',reason:'本次等待预算已用完'};continue;}
      if(row.dependencies.some(other=>!other.result))continue;
      if(active.size>=parallelism||[...active.keys()].some(other=>other.item.accountId===row.item.accountId||clashes(other.keys,row.keys)))continue;
      if(rows.slice(0,rows.indexOf(row)).some(other=>!other.result&&other.keys&&(other.item.accountId===row.item.accountId||clashes(other.keys,row.keys))))continue;
      const {cfg}=accounts.get(row.item.accountId);
      const executionId=randomUUID(),accountId=row.item.accountId,requestId=row.preview.command?.requestId;
      const useLedger=row.preview.command?.steps?.[0]?.op==='history.resolvePending'?null:ledger;
      active.set(row,Promise.resolve().then(async()=>{
        try{if(!equivalent(resolve(accountId),cfg))throw Error('账号窗口连接已变化；请重新核验及预览');}
        catch(error){return {status:'not_started',reason:error.message};}
        let blocked;
        try{
          const reservation={accountId,jobId:executionId,requestId,keys:row.keys};
          blocked=useLedger?.reserve(reservation);
          // A completed receipt may have arrived after the previous caller's deadline.
          // Check the original job once, only in this verified account. Never replay it.
          if(blocked?.accountId===accountId&&blocked.jobId){
            const seen=checkedBlockers.get(accountId)??new Set();checkedBlockers.set(accountId,seen);
            const remaining=Math.min(1000,deadline-Date.now());
            if(remaining>0&&!seen.has(blocked.jobId)){
              seen.add(blocked.jobId);
              let receipt;
              try{receipt=await readReceipt(cfg,'xutu_result',{jobId:blocked.jobId},remaining);}catch{}
              const original=receipt?.result?.requestId;
              if(receipt?.id===blocked.jobId&&((original&&original===blocked.requestId)||
                (!original&&writeStatus(receipt.result)==='not_executed'))&&
                useLedger.settle(accountId,receipt))blocked=useLedger.reserve(reservation);
              else if(reconcile&&blocked.requestId&&Date.now()<deadline&&
                await reconcile(cfg,accountId,blocked,deadline))blocked=useLedger.reserve(reservation);
            }
          }
        }
        catch(error){return {status:'not_started',reason:error.message};}
        if(blocked)return {status:'blocked',...(blocked.accountId===accountId?{blockedBy:{jobId:blocked.jobId,requestId:blocked.requestId}}:{}),reason:'此目标或账号还有未核对的工作区写入；未发送本项。请用原 jobId 核对回执，不要重发。'};
        const result=await execute(cfg,row.preview,{approval:args.approval,allowReview:args.allowReview??false,allowUnclassified:args.allowUnclassified??false,deadline,executionId,wait:true});
        if(useLedger){
          try{
            if(['success','no_change','skipped','not_started','not_executed','interrupted','pending','stopped'].includes(result.status))useLedger.release(accountId,executionId);
            else if(result.jobId&&result.jobId!==executionId){useLedger.swap(accountId,executionId,result.jobId);}
          }catch(error){return {...result,coordinationWarning:error.message};}
        }
        return result;
      })
      .then(result=>{row.result=result;},error=>{row.result={status:'unconfirmed',jobId:executionId,requestId,reason:error.message};})
        .finally(()=>active.delete(row)));
    }
    if(!active.size)break;
    await Promise.race(active.values());
  }
  const results=rows.map(({item,result})=>({...item,...result}));
  const groups={saved:[],pending:[],uncertain:[],noChange:[],notExecuted:[]};
  for(const [index,r] of results.entries()){
    const key=r.status==='success'?'saved':r.status==='pending'?'pending':r.status==='no_change'?'noChange':uncertain.has(r.status)?'uncertain':'notExecuted';
    const step=r.result?.steps?.[0],data=step?.data;
    const applicationId=r.status==='pending'?(data?.requestId??data?.record?.id):undefined;
    const row=rows[index],target=row.preview?.command?.steps?.[0];
    const targetId=step?.targetId??target?.target?.id??target?.params?.taskId??target?.params?.targetId??target?.params?.projectId??data?.task?.id;
    const reviewer=typeof data?.reviewer==='string'&&data.reviewer.length<=100&&!/[\p{Cc}\p{Cf}]/u.test(data.reviewer)?data.reviewer.trim():'';
    const guidance=r.status==='pending'?{...(reviewer?{reviewer}:{}),next:'已送审，勿重提。用原申请查询进度；由有权限的审批人处理后，再核对业务是否生效。'}:
      row.preview?.result?.steps?.[0]?.data?.permission?.decision==='denied'?{next:'当前账号无此权限；请由有权人处理或走官网授权。不自动换号或重提。'}:{};
    if(r.status==='stopped'){(groups.stopped??=[]).push({accountId:r.accountId,previewJobId:r.previewJobId,jobId:r.jobId,requestId:r.requestId??row.preview?.command?.requestId,targetId});continue;}
    groups[key].push({accountId:r.accountId,previewJobId:r.previewJobId,jobId:r.jobId,requestId:r.requestId??row.preview?.command?.requestId,applicationId,targetId,...guidance});
  }
  // Build a conservative continuation, not a replay list. Keep original dependency edges
  // among undispatched items and require exact old receipts for work outside the new batch.
  const continuation=[],included=new Set();
  for(const [i,row] of rows.entries()){
    if(!['blocked','not_started'].includes(row.result.status)||row.result.blockKind==='dependency_failed')continue;
    const guards=[...row.guards],dependsOn=[];let safe=true;
    for(const prior of rows.slice(0,i)){
      const dep=row.dependencies.includes(prior),same=prior.item.accountId===row.item.accountId;
      const conflict=prior.keys&&row.keys&&clashes(prior.keys,row.keys);
      if(!dep&&!same&&!conflict||dependencyMet(prior.result.status))continue;
      if(included.has(prior)){if(dep)dependsOn.push(prior.item);continue;}
      if(!dep&&!conflict&&prior.result.status==='not_executed')continue;
      const requestId=prior.result.requestId??prior.preview?.command?.requestId;
      if(!uncertain.has(prior.result.status)||!prior.result.jobId||!requestId){safe=false;break;}
      guards.push({accountId:prior.item.accountId,jobId:prior.result.jobId,requestId,require:dep||conflict?'applied':'settled'});
    }
    if(safe&&guards.length<=30){included.add(row);continuation.push({...row.item,...(dependsOn.length?{dependsOn}:{}),...(guards.length?{afterReceipts:guards}:{})});}
  }
  return {results,groups,unprocessed:rows.filter(({result})=>['blocked','not_started'].includes(result?.status)).map(({item})=>item),continuation,
    next:'仅用 continuation 中未派发的项续跑，并保留 afterReceipts 和 dependsOn；不要重放原批。过期项未写入时只重新预览该项。'};
}