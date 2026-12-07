import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const settings = JSON.parse(fs.readFileSync(path.join(here,'settings.json'),'utf8'));
export const home = process.env.MDY_BROWSER_HOME || path.join(process.env.LOCALAPPDATA,'MDYPlanBrowser');
export const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
export function save(file,value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
  try { fs.renameSync(temp,file); } finally { fs.rmSync(temp,{force:true}); }
}
export function profile(id) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw Error('账号窗口编号无效');
  const dir=path.join(home,'profiles',id);
  const info=read(path.join(dir,'profile.json'));
  if (info.id!==id) throw Error('账号窗口资料不匹配');
  return {...info,dir};
}
export function profiles() {
  const root=path.join(home,'profiles');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter(n=>/^[a-f0-9]{12}$/.test(n) && fs.existsSync(path.join(root,n,'profile.json'))).map(profile).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
}
export function createProfile(name,requestedSlot,{neutral=false}={}) {
  name=String(name||'').trim();
  if (!name || name.length>40 || /[\x00-\x1f]/.test(name)) throw Error('请输入 1 至 40 字的账号窗口名称');
  if (!neutral&&profiles().some(p=>p.name===name)) throw Error('已经有同名账号窗口');
  const rows=profiles();
  let slot=requestedSlot || 1;
  if(requestedSlot===undefined)while(rows.some(p=>p.slot===slot))slot++;
  if(!Number.isSafeInteger(slot)||slot<1||slot>999||rows.some(p=>p.slot===slot))throw Error('账号位已使用');
  const id=slot.toString(16).padStart(12,'0');
  const root=path.join(home,'profiles');fs.mkdirSync(root,{recursive:true});
  fs.mkdirSync(path.join(root,id));
  save(path.join(root,id,'profile.json'),{id,name,slot});
  return profile(id);
}
export async function rpc(cfg,method,params={},timeout=10000) {
  const url=new URL(cfg.url);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.origin!==cfg.url) throw Error('本机服务地址无效');
  const res=await fetch(url.origin+'/mcp',{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.clientToken},
    body:JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method,params})});
  if (!res.ok) throw Error('本机服务返回 '+res.status);
  const body=await res.json();
  if(body.error) throw Error(body.error.message);
  return body.result;
}
export async function call(cfg,name,args,timeout) {
  const r=await rpc(cfg,'tools/call',{name,arguments:args},timeout);
  if(r.isError) throw Object.assign(Error(r.content[0].text),{code:'MCP_TOOL_REJECTED'});
  return JSON.parse(r.content[0].text);
}
export async function receipt(cfg,id,ms=25000) {
  const until=Date.now()+ms;
  do {
    const r=await call(cfg,'xutu_result',{jobId:id});
    if(r.status==='completed') return r;
    await new Promise(resolve=>setTimeout(resolve,250));
  } while(Date.now()<until);
  throw Error('未收到最终回执，请查询原 jobId '+id);
}

// A short polling deadline does not change the relay job or infer its website outcome.
export async function observeReceipt(cfg,id,deadline,invoke=call,wait=false) {
  let latest={id,status:'receipt_unavailable'};
  while(Date.now()<deadline){
    try{
      const remaining=Math.max(1,deadline-Date.now());
      latest=await invoke(cfg,'xutu_result',{jobId:id,...(wait&&remaining>150?{waitMs:Math.min(8000,remaining-100)}:{})},remaining);
    }catch(error){return {...latest,reason:error.message};}
    if(latest.status==='completed')return latest;
    const remaining=deadline-Date.now();
    if(remaining>0)await new Promise(resolve=>setTimeout(resolve,Math.min(250,remaining)));
  }
  return latest;
}

export async function readIdentity(cfg,id,login=false,deadline){
  const {jobId}=await call(cfg,login?'xutu_login':'xutu_status',{},deadline===undefined?undefined:Math.max(1,deadline-Date.now()));
  if(!jobId)throw Error('账号窗口未连通');
  const {result,status}=deadline===undefined?await receipt(cfg,jobId):await observeReceipt(cfg,jobId,deadline,call,true);
  if(status!=='completed')throw Error('身份核验尚未完成，请查询原 jobId '+jobId);
  if(result?.accountId!==id||typeof result.verified!=='boolean')throw Error('请重启账号窗口以核验身份');
  if(result.verified&&(!result.expectedUsername||result.username!==result.expectedUsername||!result.actor))throw Error('服务器身份不符');
  return result;
}
