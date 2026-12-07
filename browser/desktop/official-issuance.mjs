import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {read,save} from '../common.mjs';
import {apiAccessPage,validToken} from './official-api.mjs';

const origin=new URL(apiAccessPage).origin,tokenURL=origin+'/api/access/tokens';
const ttl=120_000;
const dates=value=>{
  if(!(Number.isSafeInteger(value)||(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-][0-9:]+)$/.test(value))))return null;
  const time=typeof value==='number'?value:Date.parse(value);
  return time>=0&&time<4_102_444_800_000?new Date(time).toISOString():null;
};
const stable=new Set(['saved','rejected','uncaptured','storage_failed','unknown']);
const needsReview=new Set(['uncaptured','storage_failed','unknown']);

async function json(response){
  if(response.redirected||!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){
    void response.body?.cancel().catch(()=>{});throw Error();
  }
  const reader=response.body.getReader(),chunks=[];let bytes=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536)throw Error();chunks.push(Buffer.from(value));}
    return JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
  }finally{void reader.cancel().catch(()=>{});}
}

export function officialIssuance({account,credential,requireVerified,allowed,watchSession,request,confirm,onPrepared=()=>{},now=Date.now}){
  const journal=path.join(account.dir,'official-issuance.json');
  let pending=null,busy=false,generation=0;
  function previous(){
    try{const {status}=read(journal);return stable.has(status)?status:'unknown';}
    catch(error){return error.code==='ENOENT'?null:'unknown';}
  }
  function status(){
    if(pending&&(now()>=pending.expires||!permitted()))pending=null;
    return {local:credential.info(account),bearerIdentity:'not_verified',lastOutcome:previous(),
      pending:pending?{id:pending.id,purpose:pending.purpose,expiresAt:new Date(pending.expires).toISOString()}:null,busy};
  }
  async function username(){
    const info=await requireVerified();
    if(info?.verified!==true||info.accountId!==account.id||!info.username||info.username!==info.expectedUsername)throw Error();
    return info.username;
  }
  const permitted=()=>{try{return allowed()===true;}catch{return false;}};
  async function query(body,signal){
    return request(tokenURL,{method:body?'POST':'GET',credentials:'include',cache:'no-store',redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),headers:body?{Accept:'application/json','Content-Type':'application/json',Origin:origin}:{Accept:'application/json'},
      body:body?JSON.stringify(body):undefined});
  }
  async function mcp(args,signal){
    if(!permitted())return {outcome:'not_authorized'};
    if(!args||Array.isArray(args)||!['status','list','prepare'].includes(args.action)||Object.keys(args).some(k=>!['action','purpose'].includes(k))||
      (args.action==='prepare'?(typeof args.purpose!=='string'||!/[\p{L}\p{N}]/u.test(args.purpose)||!/^[\p{L}\p{N} _.-]{1,40}$/u.test(args.purpose)):args.purpose!==undefined))return {outcome:'invalid'};
    try{
      if(args.action==='status'){await username();return permitted()&&!signal.aborted?{outcome:'ok',...status()}:{outcome:'not_authorized'};}
      const watcher=watchSession();
      try{
        const active=AbortSignal.any([watcher.signal,signal]);
        const user=await username();
        if(active.aborted||!permitted())return {outcome:'not_authorized'};
        if(args.action==='prepare'){
          const before=status();
          if(needsReview.has(before.lastOutcome))return {outcome:'check_official_site'};
          if(before.pending||busy)return {outcome:'busy',...before};
          pending={id:randomUUID(),purpose:args.purpose,username:user,expires:now()+ttl};
          try{onPrepared();}catch{/* The next panel open can load the pending request. */}
          return {outcome:'awaiting_local_confirmation',...status()};
        }
        const response=await query(null,active);
        if(!response.ok){void response.body?.cancel().catch(()=>{});return {outcome:'site_unavailable'};}
        const document=await json(response);
        if(!Array.isArray(document?.items)||active.aborted||await username()!==user||active.aborted||!permitted())return {outcome:'site_unavailable'};
        // No website-provided names, IDs, raw token or free-form text cross into MCP.
        return {outcome:'ok',total:document.items.length,items:document.items.slice(0,100).map(item=>({expiresAt:dates(item?.expires)}))};
      }finally{watcher.close();}
    }catch{return {outcome:'verification_or_site_unavailable'};}
  }
  async function approve(id){
    if(!permitted()||busy||!status().pending||pending.id!==id)return {outcome:'not_pending'};
    const entry=pending;pending=null;busy=true;
    const current=generation;
    let watcher,dispatched=false;
    try{
      watcher=watchSession();
      const valid=()=>current===generation&&!watcher.signal.aborted&&permitted();
      if(!await confirm(entry)||now()>=entry.expires||!valid())return {outcome:'cancelled'};
      const outcome=await credential.capture(account,async()=>{
        if(await username()!==entry.username||!valid()||now()>=entry.expires)return {status:'identity_changed'};
        // A crash or lost response must not turn into a second issuance.
        save(journal,{status:'unknown'});
        dispatched=true;
        const response=await query({action:'create',name:entry.purpose},watcher.signal);
        if(!response.ok){void response.body?.cancel().catch(()=>{});return {status:[401,403].includes(response.status)?'rejected':'unknown'};}
        const value=await json(response);
        if(!validToken(value?.token)||!valid()||await username()!==entry.username||!valid())return {status:'uncaptured'};
        return {token:value.token,owner:entry.username,valid};
      });
      if(dispatched)save(journal,{status:outcome});
      return {outcome};
    }catch{return {outcome:dispatched?'unknown':'verification_or_site_unavailable'};}
    finally{watcher?.close();busy=false;}
  }
  async function acknowledge(){
    if(!permitted()||busy||!needsReview.has(previous()))return {outcome:'not_pending'};
    busy=true;
    try{
      if(!await confirm(null)||!permitted())return {outcome:'cancelled'};
      fs.rmSync(journal,{force:true});return {outcome:'acknowledged'};
    }catch{return {outcome:'storage_failed'};}
    finally{busy=false;}
  }
  return {mcp,status,approve,acknowledge,invalidate(){pending=null;generation++;}};
}