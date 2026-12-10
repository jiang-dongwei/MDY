import fs from 'node:fs';
import path from 'node:path';
import {storeFor} from './accounts.mjs';
import {here,home,read,save,settings} from '../common.mjs';

const origin='https://plan.fpgabbs.cn';
const siteSource=fs.readFileSync(path.resolve(here,'../extension/content.js'),'utf8');
const world=742;
const allowedFunctions=new Set(['capturePage','pageChunk','releasePageExport','triggerLogin','probeNativeCompatibility','readNativeAnalysis']);
function event(){const callbacks=new Set();return {addListener:fn=>callbacks.add(fn),emit:(...args)=>{for(const fn of callbacks)fn(...args);}};}
export async function attachTerminal(p,conn,views,getActive,select,create,identity) {
  const messages=event(),changes=event(),loaded=event(),startup=event(),alarms=event();
  let listener;
  const privateStore=storeFor(p);
  const file=path.join(p.dir,'terminal-settings.json');
  const state=fs.existsSync(file)?read(file):{};
  Object.assign(state,{mcpConnection:conn,mcpPairingPending:null});
  const local={
    async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,state[k]]));},
    async set(values){const delta={};for(const [k,v] of Object.entries(values)){delta[k]={oldValue:state[k],newValue:v};state[k]=v;}
      const {mcpConnection,...persist}=state;save(file,persist);changes.emit(delta,'local');},
    async remove(key){delete state[key];const {mcpConnection,...persist}=state;save(file,persist);}
  };
  function item(id){const v=views.get(id);if(!v||v.webContents.isDestroyed())throw Error('目标标签已关闭');const wc=v.webContents;
    return {id:wc.id,url:wc.getURL(),title:wc.getTitle(),active:id===getActive(),windowId:1};}
  function run(id,code,main=false){
    const t=item(id);if(!t.url.startsWith(origin+'/'))throw Error('请先打开计划站');
    const guarded='(async()=>{if(location.origin!=='+JSON.stringify(origin)+')throw Error("网页已切换");'+code+'})()';
    const wc=views.get(id).webContents;
    return main?wc.executeJavaScript(guarded):wc.executeJavaScriptInIsolatedWorld(world,[{code:guarded}]);
  }
  const chrome={
    runtime:{id:'mdy-desktop',getURL:n=>'mdy-desktop://terminal/'+n,onInstalled:event(),onStartup:startup,
      onMessage:{addListener(fn){listener=fn;}}},
    windows:{getLastFocused:async()=>({id:1})},
    permissions:{contains:async()=>true},
    storage:{local,onChanged:changes},alarms:{create(){},onAlarm:alarms},
    tabs:{onUpdated:loaded,get:async id=>item(id),query:async()=>[...views.keys()].map(item).filter(t=>t.url.startsWith(origin+'/')),
      update:async id=>{select(id);return item(id);},create:async({url})=>item(create(url)),
      sendMessage:async(id,msg)=>{const info=await identity.requireVerified();const value=await run(id,'globalThis.__mdyRegisterSiteHandler=fn=>{globalThis.__mdyHandle=fn;};'+siteSource+'\nreturn globalThis.__mdyHandle('+JSON.stringify(msg)+');');
        if(msg.kind==='api'&&msg.path==='/api/session'&&value?.ok&&value.data?.username!==info.expectedUsername)throw Error('账号身份已变化');
        return value;}},
    scripting:{executeScript:async({target,func,args=[],world:where,files})=>{
      await identity.requireVerified();
      if(files?.[0]==='content.js')return [];
      if(!func||!allowedFunctions.has(func.name))throw Error('不支持的浏览器动作');
      return [{result:await run(target.tabId,'return ('+func.toString()+')(...'+JSON.stringify(args)+');',where==='MAIN')}];
    }}
  };
  globalThis.mdyDesktopIdentity={...identity,browserVersion:settings.version,waitForJobs:true,
    async requireScopedAccount(){
      const info=await identity.requireVerified(),file=path.join(home,'workspace-access.json');
      if(info.accountId!==p.id||!fs.existsSync(file)||!read(file).ids?.includes(p.id))throw Error('当前核验账号已不在 MCP 工作区授权范围');
      return info;
    }};
  globalThis.chrome=chrome;globalThis.mdyDesktopPrivateStore=privateStore;
  await import('../../extension/background.js');
  const timer=setInterval(()=>alarms.emit({name:'xutu-mcp'}),30000);timer.unref();
  startup.emit(); // The shared runtime keeps the same preview, permission and history checks.
  return {async send(msg){return new Promise((resolve,reject)=>{if(listener(msg,{id:chrome.runtime.id,url:chrome.runtime.getURL('ui.html')},resolve)!==true)reject(Error('本机终端未就绪'));}).then(r=>{if(r?.status==='failed')throw Error(r.message||r.code);return r;});},
    loaded(id){loaded.emit(id,{status:'complete'},item(id));},
    local,run};
}
