import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {save} from '../common.mjs';
import {apiAccessPage} from './official-api.mjs';

const api=new URL('/api/v1/',apiAccessPage);
const routes=new Set(['/projects','/tasks','/project-todos','/work-tasks','/plans']);
const states=new Set(['等待','进行中','待验收','暂停','已完成','已取消']);
const idOK=value=>typeof value==='string'&&/^[\w-]{1,100}$/.test(value);
const dateOK=value=>{
  if(value==='')return true;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+'T00:00:00Z');return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===value;
};
const bodyLimit=2*1024*1024;

async function body(response){
  if(!response.body||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw Error();
  const reader=response.body.getReader(),chunks=[];let count=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>bodyLimit)throw Error();chunks.push(Buffer.from(value));}
    return JSON.parse(Buffer.concat(chunks,count).toString('utf8'));
  }finally{void reader.cancel().catch(()=>{});}
}

function rows(value){
  const items=Array.isArray(value)?value:value?.items??value?.rows??value?.data?.items??value?.data?.rows??value?.data;
  if(!Array.isArray(items))throw Error();return items;
}

export function documentedBusiness({account,credential,requireVerified,allowed,confirm=async()=>false,root,request=globalThis.fetch,now=Date.now,sessionGeneration=()=>0}){
  const stash=new Map(),journal=path.join(root,'api-task-protection');
  async function verify(){
    if(!allowed())throw Error();
    const site=await requireVerified();
    const assigned=credential.businessIdentity(account);
    if(!allowed()||!site.verified||site.accountId!==account.id||!assigned||assigned.username!==site.username||site.username!==site.expectedUsername)throw Error();
    return assigned.id;
  }
  async function send(route,query,assigned,signal,payload){
    if(!(payload?route==='/tasks/update':routes.has(route))||signal.aborted||!allowed())throw Error();
    const token=credential.businessToken(account,assigned);
    const url=new URL(route.slice(1),api);if(query)url.search=query.toString();
    return request(url.href,{method:payload?'POST':'GET',headers:{Accept:'application/json',Authorization:'Bearer '+token,
      ...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined,
      credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  }
  async function read(route,query,assigned,signal){
    const response=await send(route,query,assigned,signal);
    if(response.status!==200||response.redirected){void response.body?.cancel().catch(()=>{});throw Error([401,403].includes(response.status)?'api_denied':'api_unavailable');}
    return rows(await body(response));
  }
  async function snapshot(id,assigned,signal){
    const matches=(await read('/tasks',new URLSearchParams({id,page:1,size:2}),assigned,signal)).filter(item=>item?.id===id);
    const t=matches[0];if(matches.length!==1||!states.has(t?.status)||typeof t?.targetDate!=='string')throw Error('task_snapshot_unavailable');
    return {status:t.status,targetDate:t.targetDate};
  }
  async function run(args,externalSignal){
    const generation=sessionGeneration();
    const signal={get aborted(){return externalSignal.aborted||sessionGeneration()!==generation;}};
    if(args?.accountId!==account.id||!allowed()||signal.aborted)return {outcome:'unavailable'};
    try{
      const assigned=await verify();
      if(args.action==='read'){
        const query=new URLSearchParams({page:args.page??1,size:args.size??20});
        if(typeof args.resource!=='string'||!routes.has('/'+args.resource)||!/^[1-9]\d{0,3}$/.test(query.get('page'))||!/^(?:[1-9]|[1-4]\d|50)$/.test(query.get('size')))return {outcome:'invalid'};
        if(args.id!==undefined){if(!idOK(args.id)||args.resource==='project-todos')return {outcome:'invalid'};query.set('id',args.id);}
        const items=await read('/'+args.resource,query,assigned,externalSignal);
        if(signal.aborted||await verify()!==assigned)return {outcome:'unavailable'};
        if(items.length>Number(query.get('size')))return {outcome:'invalid_response'};
        const fields=['id','projectId','planId','projectNumber','title','name','subject','shortName','status','targetDate'];
        return {outcome:'read',assignment:'user_selected',items:items.map(item=>Object.fromEntries(fields.filter(k=>typeof item?.[k]==='string'&&item[k].length<=300).map(k=>[k,item[k]])))};
      }
      if(args.action==='preview'){
        const input=args.items;
        if(!Array.isArray(input)||!input.length||input.length>5||new Set(input.map(x=>x?.id)).size!==input.length)return {outcome:'invalid'};
        for(const x of input){
          if(!idOK(x?.id)||!x.changes||typeof x.changes!=='object'||Array.isArray(x.changes)||!Object.keys(x.changes).length||Object.keys(x.changes).some(k=>!['status','targetDate'].includes(k))||
            ('status' in x.changes&&!states.has(x.changes.status))||('targetDate' in x.changes&&!dateOK(x.changes.targetDate)))return {outcome:'invalid'};
        }
        for(const [key,value] of stash)if(now()>=value.expires)stash.delete(key);
        if(stash.size>=40)return {outcome:'busy'};
        const items=[];
        for(const x of input){if(signal.aborted)return {outcome:'unavailable'};const before=await snapshot(x.id,assigned,externalSignal);const after={...before,...x.changes};if(JSON.stringify(before)!==JSON.stringify(after))items.push({id:x.id,before,after,changes:{...x.changes}});}
        if(signal.aborted)return {outcome:'unavailable'};
        if(!items.length)return {outcome:'no_change'};
        const previewId=randomUUID();stash.set(previewId,{assigned,items,expires:now()+120000});
        return {outcome:'preview',previewId,items,atomicConflictProtection:false};
      }
      if(args.action!=='execute'||args.approval!=='1')return {outcome:'invalid'};
      const preview=stash.get(args.previewId);
      if(!preview||preview.assigned!==assigned||now()>=preview.expires)return {outcome:'preview_expired_or_changed'};
      stash.delete(args.previewId);
      if(!await confirm(preview.items)||signal.aborted||now()>=preview.expires||await verify()!==assigned)return {outcome:'not_confirmed'};
      fs.mkdirSync(journal,{recursive:true});
      // Exclusive across account windows; ambiguous outcomes retain both protections on disk.
      const accountPath=path.join(journal,'account-'+account.id+'.json');
      try{fs.writeFileSync(accountPath,JSON.stringify({previewId:args.previewId}),{flag:'wx'});}catch{return {outcome:'busy_or_needs_review'};}
      let retainAccount=false,stopBatch=false;
      try{
        const results=[];
        for(const item of preview.items){
          if(retainAccount||stopBatch||signal.aborted||now()>=preview.expires){results.push({id:item.id,outcome:'not_sent'});continue;}
          const lock=path.join(journal,'target-'+item.id+'.json');
          try{fs.writeFileSync(lock,JSON.stringify({previewId:args.previewId,accountId:account.id}),{flag:'wx'});}catch{results.push({id:item.id,outcome:'busy_or_needs_review'});continue;}
          let sent=false,accepted=false,outcome='not_sent',observed;
          try{
            if(await verify()!==assigned||signal.aborted||JSON.stringify(await snapshot(item.id,assigned,externalSignal))!==JSON.stringify(item.before))outcome='changed';
            else if(!signal.aborted&&now()<preview.expires){
              sent=true;
              const r=await send('/tasks/update',null,assigned,externalSignal,{id:item.id,changes:item.changes});
              accepted=!r.redirected&&[200,201].includes(r.status);
              try{await r.body?.cancel();}catch{}
              if([400,401,403,404,409,412].includes(r.status))outcome='rejected';
              else outcome='unknown'; // 201 alone does not distinguish approval from effective save.
              if([401,403].includes(r.status))stopBatch=true;
            }
          }catch{if(sent)outcome='unknown';}
          finally{
            if(outcome==='unknown'){
              retainAccount=true;
              try{if(!signal.aborted&&await verify()===assigned&&!signal.aborted)observed=await snapshot(item.id,assigned,externalSignal);}catch{}
              if(accepted&&observed&&Object.keys(item.changes).every(k=>observed[k]===item.after[k]))outcome='observed_unconfirmed';
              try{save(lock,{previewId:args.previewId,accountId:account.id,outcome});}catch{}
            }else fs.rmSync(lock,{force:true});
          }
          results.push({id:item.id,outcome,...(observed?{observed}:{})});
        }
        return {outcome:'batch',results};
      }finally{if(!retainAccount)fs.rmSync(accountPath,{force:true});}
    }catch(error){return {outcome:['api_denied','api_unavailable','task_snapshot_unavailable'].includes(error?.message)?error.message:'unavailable'};}
  }
  return {run,invalidate(){stash.clear();}};
}