import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {read,save} from '../common.mjs';
import {open,seal} from './vault.mjs';

export const apiAccessPage='https://plan.fpgabbs.cn/api-access.html';
const probeURL=new URL('/api/v1/tasks?page=1&size=1',apiAccessPage).href;
export const validToken=token=>typeof token==='string'&&token.length<=4096&&/^[A-Za-z0-9._~+/-]+=*$/.test(token);
const checks=new Set(['available','unauthorized','forbidden','unavailable']);

async function probe(request,token){
  try{
    // Never reuse the website session or forward the bearer across a redirect.
    const response=await request(probeURL,{method:'GET',credentials:'omit',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
    void response.body?.cancel().catch(()=>{});
    if(response.status===401)return 'unauthorized';
    if(response.status===403)return 'forbidden';
    if(response.status===200&&/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))return 'available';
  }catch{/* Do not forward exceptions, headers or website content to IPC or logs. */}
  return 'unavailable';
}

export function officialAPI({request=globalThis.fetch,protect=seal,unprotect=open,owner=()=>null}={}){
  // Separate from terminal private storage: no MCP or website route can read this file.
  const file=account=>path.join(account.dir,'official-api.json');
  function load(account){
    try{
      const record=read(file(account));
      if(typeof record.protected!=='string'||!record.protected||!checks.has(record.check))return {check:'locked'};
      return record;
    }catch(error){return error.code==='ENOENT'?null:{check:'locked'};}
  }
  function info(account){
    const record=load(account);
    const status={configured:!!record,check:record?.check||'unconfigured'};
    if(record?.provenance==='verified_session'){
      try{if(!record.owner||owner(account)!==record.owner)return {...status,check:'locked'};}
      catch{return {...status,check:'locked'};}
      status.provenance='verified_session';
    }
    return status;
  }
  function result(account,outcome){return {outcome,...info(account)};}
  const pending=new Set();
  const consentFile=account=>path.join(account.dir,'official-business-consent.json');
  function assignment(account){
    const record=load(account),username=owner(account);
    if(!record?.protected||!username||(record.owner&&record.owner!==username))return null;
    return {record,username,id:createHash('sha256').update(record.protected).digest('hex')};
  }
  function businessIdentity(account){
    try{
      const current=assignment(account),consent=read(consentFile(account));
      return current&&current.record.check==='available'&&consent.id===current.id&&consent.username===current.username?current:null;
    }catch{return null;}
  }
  function enableBusiness(account,expected){
    const current=assignment(account);
    if(!current||current.id!==expected||current.record.check!=='available'||pending.has(file(account)))return false;
    save(consentFile(account),{id:current.id,username:current.username});return true;
  }
  function businessToken(account,id){
    const current=businessIdentity(account);
    if(!current||current.id!==id||pending.has(file(account)))throw Error('credential_changed');
    let token=unprotect(current.record.protected);
    if(current.record.provenance==='verified_session'){
      const binding=JSON.parse(token);if(binding.owner!==current.username)throw Error('credential_changed');token=binding.token;
    }
    if(!validToken(token))throw Error('credential_locked');return token;
  }
  async function verify(account,input,retest,{expected,authorize}={}){
    const key=file(account);
    if(pending.has(key))return result(account,'busy');
    const before=load(account);
    let token=input;
    if(retest){
      if(!before)return result(account,'unconfigured');
      try{
        if(!before.protected)throw Error();
        token=unprotect(before.protected);
        if(before.provenance==='verified_session'){
          const binding=JSON.parse(token);
          if(!before.owner||binding.owner!==before.owner||binding.owner!==owner(account))throw Error();
          token=binding.token;
        }
        if(!validToken(token))throw Error();
      }
      catch{return {...result(account,'locked'),check:'locked'};}
    }
    if(!validToken(token))return result(account,'invalid');
    pending.add(key);
    try{
      const check=await probe(request,token);
      if(!retest&&check!=='available')return result(account,check);
      if(expected){
        try{if(authorize)await authorize();if(owner(account)!==expected)return result(account,'changed');}
        catch{return result(account,'changed');}
      }
      // If another account window saved or removed a credential during the probe, leave it alone.
      if(JSON.stringify(load(account))!==JSON.stringify(before))return result(account,'changed');
      try{save(key,{protected:retest?before.protected:protect(token),check,
        ...(retest&&before.provenance==='verified_session'?{provenance:'verified_session',owner:before.owner}:{})});}
      catch{return result(account,'storage');}
      return result(account,retest?check:'saved');
    }finally{pending.delete(key);}
  }
  async function capture(account,issue){
    const key=file(account);
    if(pending.has(key))return 'busy';
    const before=load(account);
    pending.add(key);
    try{
      try{if(unprotect(protect('mdy-vault-check'))!=='mdy-vault-check')return 'storage_failed';}
      catch{return 'storage_failed';}
      const issued=await issue();
      if(!issued.token)return issued.status;
      if(!validToken(issued.token)||JSON.stringify(load(account))!==JSON.stringify(before))return 'uncaptured';
      const check=await probe(request,issued.token);
      if(check!=='available'||!issued.valid()||owner(account)!==issued.owner||JSON.stringify(load(account))!==JSON.stringify(before))return 'uncaptured';
      try{save(key,{protected:protect(JSON.stringify({token:issued.token,owner:issued.owner})),check,provenance:'verified_session',owner:issued.owner});}
      catch{return 'storage_failed';}
      return 'saved';
    }finally{pending.delete(key);}
  }
  return {info,capture,enableBusiness,businessIdentity,businessToken,assignment,disableBusiness:account=>fs.rmSync(consentFile(account),{force:true}),save:(account,token,policy)=>verify(account,typeof token==='string'?token.trim():null,false,policy),
    test:(account,policy)=>verify(account,null,true,policy),remove(account){
      if(pending.has(file(account)))return result(account,'busy');
      try{fs.rmSync(file(account),{force:true});}catch{return result(account,'storage');}
      return result(account,'removed');
    }};
}