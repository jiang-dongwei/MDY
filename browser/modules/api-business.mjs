import {randomUUID} from 'node:crypto';

// Transport-independent pilot. No production transport is installed until the
// site documents token subject, conditional mutation, and explicit receipts.
const paths=Object.freeze({projects:'/projects',tasks:'/tasks',todos:'/project-todos',work:'/work-tasks',plans:'/plans'});
const statuses=new Set(['等待','进行中','待验收','暂停','已完成','已取消']);
const ident=value=>typeof value==='string'&&/^[\w-]{1,100}$/.test(value);
const version=value=>typeof value==='string'&&/^[\w.:-]{1,100}$/.test(value);
const date=value=>{
  if(value==='')return true;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+'T00:00:00Z');return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===value;
};
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const pick=(value,keys)=>Object.fromEntries(keys.filter(key=>typeof value[key]==='string'&&value[key].length<=300).map(key=>[key,value[key]]));

export function businessAPI({transport,now=Date.now}={}){
  const previews=new Map(),unknown=new Map(),reserved=new Set();
  const off=()=>({outcome:'disabled_until_official_contract'});
  async function verified(accountId){
    if(!ident(accountId))throw Error('invalid_account');
    const proof=await transport.verify(accountId);
    if(proof?.accountId!==accountId||!ident(proof.expectedSubject)||proof.expectedSubject!==proof.bearerSubject||!ident(proof.credentialId))throw Error('identity_unverified');
    return proof.credentialId;
  }
  async function list(accountId,resource,params={}){
    if(!transport)return off();
    if(!Object.hasOwn(paths,resource)||!object(params)||Object.keys(params).some(k=>!['page','size','q','id'].includes(k)))throw Error('invalid_query');
    const {page=1,size=20,q,id}=params;
    if(!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(size)||size<1||size>50||
      (q!==undefined&&(typeof q!=='string'||q.length>80))||(id!==undefined&&(resource==='todos'||!ident(id))))throw Error('invalid_query');
    const credential=await verified(accountId);
    const query=new URLSearchParams({page,size});if(q)query.set('q',q);if(id)query.set('id',id);
    const result=await transport.read({accountId,credential,path:paths[resource],query});
    if(!Array.isArray(result?.items)||result.items.length>size||result.items.some(item=>!object(item)||!ident(item.id)))throw Error('invalid_response');
    return {outcome:'read',page,items:result.items.map(item=>pick(item,['id','name','title','subject','status','targetDate','projectId','planId']))};
  }
  async function listBatch(accountId,items){
    if(!transport)return off();
    if(!Array.isArray(items)||!items.length||items.length>12)throw Error('invalid_batch');
    const results=[];
    for(let i=0;i<items.length;i+=3)results.push(...await Promise.all(items.slice(i,i+3).map(async item=>{
      try{return await list(accountId,item.resource,item.params);}
      catch{return {outcome:'read_failed'};}
    })));
    return {outcome:'read_batch',results};
  }
  async function snapshot(accountId,credential,taskId){
    const value=await transport.taskSnapshot({accountId,credential,taskId});
    if(value?.id!==taskId||!version(value.revision)||!statuses.has(value.status)||!date(value.targetDate)||value.writeMode!=='direct')throw Error('unsafe_snapshot');
    return {revision:value.revision,status:value.status,targetDate:value.targetDate};
  }
  async function preview(accountId,taskId,changes){
    if(!transport||transport.conditionalTaskWrites!==true)return off();
    if(!ident(taskId)||!object(changes)||!Object.keys(changes).length||Object.keys(changes).some(key=>!['status','targetDate'].includes(key))||
      (Object.hasOwn(changes,'status')&&!statuses.has(changes.status))||(Object.hasOwn(changes,'targetDate')&&!date(changes.targetDate)))throw Error('invalid_changes');
    for(const [id,p] of previews)if(now()>=p.expires)previews.delete(id);
    if(previews.size>=100)return {outcome:'busy'};
    const credential=await verified(accountId),before=await snapshot(accountId,credential,taskId);
    const after={status:before.status,targetDate:before.targetDate,...changes};
    if(after.status===before.status&&after.targetDate===before.targetDate)return {outcome:'no_change'};
    const id=randomUUID();previews.set(id,{accountId,credential,taskId,before,after,changes:{...changes},expires:now()+120000});
    return {outcome:'preview',id,accountId,taskId,before,after};
  }
  async function execute(accountId,id,approval){
    if(!transport||transport.conditionalTaskWrites!==true)return off();
    const p=previews.get(id);
    if(!p||p.accountId!==accountId||approval!=='1'||now()>=p.expires)return {outcome:'not_confirmed'};
    previews.delete(id);
    // Block same-account writes and the same target through any account.
    const keys=['account:'+accountId,'task:'+p.taskId];
    if(keys.some(k=>reserved.has(k)||unknown.has(k)))return {outcome:'blocked'};
    for(const k of keys)reserved.add(k);
    let dispatched=false,fresh;
    const uncertain=async()=>{
      for(const k of keys)unknown.set(k,id);
      let observed;
      try{if(await verified(accountId)===p.credential)observed=await snapshot(accountId,p.credential,p.taskId);}catch{/* No retry. */}
      return {outcome:'unknown',id,taskId:p.taskId,...(observed?{observed}:{})};
    };
    try{
      if(await verified(accountId)!==p.credential)return {outcome:'identity_changed'};
      fresh=await snapshot(accountId,p.credential,p.taskId);
      if(JSON.stringify(fresh)!==JSON.stringify(p.before)||now()>=p.expires)return {outcome:'stale_preview'};
      // The injected transport must enforce the revision on the server atomically.
      dispatched=true;
      const receipt=await transport.updateTask({accountId,credential:p.credential,path:'/tasks/update',
        id:p.taskId,changes:p.changes,expectedRevision:fresh.revision,requestId:id});
      if(['denied','conflict'].includes(receipt?.outcome))return {outcome:receipt.outcome,id};
      if(receipt?.taskId===p.taskId&&receipt.requestId===id){
        if(receipt.outcome==='pending'&&ident(receipt.applicationId))return {outcome:'pending',id,taskId:p.taskId,applicationId:receipt.applicationId};
        const after=receipt.after;
        if(receipt.outcome==='saved'&&version(after?.revision)&&after.revision!==fresh.revision&&after.status===p.after.status&&after.targetDate===p.after.targetDate){
          return {outcome:'saved',id,taskId:p.taskId,after:pick(after,['revision','status','targetDate'])};
        }
      }
      // Observation helps reconcile the receipt; matching fields alone don't prove who wrote them.
      return await uncertain();
    }catch{return dispatched?await uncertain():{outcome:'preflight_failed'};}
    finally{for(const k of keys)reserved.delete(k);}
  }
  async function executeBatch(accountId,ids,approval){
    if(!transport||transport.conditionalTaskWrites!==true)return off();
    if(approval!=='1'||!Array.isArray(ids)||!ids.length||ids.length>12||new Set(ids).size!==ids.length)return {outcome:'not_confirmed'};
    const selected=ids.map(id=>previews.get(id));
    if(selected.some(p=>!p||p.accountId!==accountId||now()>=p.expires)||new Set(selected.map(p=>p.taskId)).size!==ids.length)return {outcome:'not_confirmed'};
    const groups={};
    for(const id of ids){const result=await execute(accountId,id,approval);(groups[result.outcome]??=[]).push({id,...result});}
    return {outcome:'batch',groups};
  }
  return {list,listBatch,preview,execute,executeBatch};
}