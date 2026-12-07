import path from 'node:path';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {here,home,settings,profiles,profile,createProfile,read,rpc,call} from './common.mjs';
import {checkUpdates} from './updates.mjs';
import {setupClients} from './client-setup.mjs';
import {gateway} from './gateway.mjs';
import {serve} from './modules/service.mjs';
const [op,arg]=process.argv.slice(2);
async function detached(file,args) {
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  // On Windows windowsHide also sets SW_HIDE for a GUI executable. Electron
  // decides itself whether this profile opens a window or stays in the background.
  const child=spawn(file,args,{cwd:home,env,detached:true,stdio:'ignore'});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();return child;
}
async function online(p) {
  try{const cfg=read(path.join(p.dir,'connection.json'));return (await rpc(cfg,'initialize',{},600)).serverInfo.name==='xutu-terminal';}catch{return false;}
}
async function main(){
  if(op==='launch'||op==='restart'){
    if(op==='restart'&&arg!==settings.version)throw Error('重启目标版本不一致');
    let p=profiles().sort((a,b)=>a.slot-b.slot)[0];
    if(!p){try{p=createProfile('登录计划站',1,{neutral:true});}catch(e){p=profiles()[0];if(!p)throw e;}}
    const chosen=path.join(home,'active-profile.json');
    if(fs.existsSync(chosen)){const preferred=profiles().find(a=>a.id===read(chosen).id);if(preferred)p=preferred;}
    const restart=path.join(home,'restart-accounts.json'),args=['--launch-group'];
    const snapshot=fs.existsSync(restart)?fs.readFileSync(restart,'utf8'):null;
    if(snapshot){
      const saved=JSON.parse(snapshot),available=profiles();
      p=available.find(a=>a.id===saved.active)||p;
      const valid=ids=>Array.isArray(ids)?available.filter(a=>a.id!==p.id&&ids.includes(a.id)).map(a=>a.id):[];
      args.push('--restore='+valid(saved.others).join(','),'--restore-hidden='+valid(saved.hidden).join(','));
    }
    if(process.env.MDY_QA_HIDDEN==='1'&&path.basename(home).startsWith('mdy-browser-qa-'))args.push('--smoke');
    const exe=path.resolve(here,'../engine/MDYWorkspace.exe');
    if(op==='launch'&&!snapshot){await detached(exe,[p.id,...args]);return {id:p.id};}
    const token=randomUUID(),readyDir=path.join(home,'restart-ready'),ready=path.join(readyDir,token+'.json');
    const errorFile=path.join(p.dir,'last-error.json');
    fs.mkdirSync(readyDir,{recursive:true});fs.rmSync(errorFile,{force:true});
    const child=await detached(exe,[p.id,...args,'--restart-token='+token]);
    try{
      const end=Date.now()+65000;
      let exitedAt=0;
      while(Date.now()<end){
        if(fs.existsSync(ready)){
          const result=read(ready);
          if(result.id!==p.id||result.version!==settings.version||(!result.visible&&!args.includes('--smoke'))||!await online(p))throw Error('新版窗口或账号连接未就绪');
          if(snapshot&&fs.existsSync(restart)&&fs.readFileSync(restart,'utf8')===snapshot)fs.rmSync(restart);
          return {id:p.id,pid:result.pid,version:result.version};
        }
        if(fs.existsSync(errorFile))throw Error(read(errorFile).error);
        if(child.exitCode!==null||child.signalCode){
          exitedAt||=Date.now();
          // Electron may delegate to an already-starting instance of this profile.
          if(Date.now()-exitedAt>3000&&!fs.existsSync(path.join(p.dir,'session.lock')))throw Error('新版浏览器提前退出');
        }
        await new Promise(r=>setTimeout(r,150));
      }
      throw Error('新版窗口未在规定时间内就绪');
    }finally{fs.rmSync(ready,{force:true});}
  }
  if(op==='list')return {accounts:profiles().map(({id,name,slot})=>({id,name,slot}))};
  if(op==='add'){const {id,name}=createProfile(arg);return {id,name};}
  if(op==='open'){
    const p=profile(arg);if(await online(p))return {message:'该窗口已打开，请在任务栏选择计划站。'};
    const errorFile=path.join(p.dir,'last-error.json');fs.rmSync(errorFile,{force:true});
    await detached(path.resolve(here,'../engine/MDYWorkspace.exe'),[path.join(here,'desktop'),arg]);
    for(let i=0;i<45;i++){
      await new Promise(r=>setTimeout(r,250));
      if(await online(p))return {message:'已打开 '+p.name+' 的专用窗口，请在网页中核对登录姓名。'};
      if(fs.existsSync(errorFile))throw Error(read(errorFile).error);
    }
    throw Error('窗口尚未就绪，可使用连接检查查看状态');
  }
  if(op==='status'){
    const p=profile(arg);if(!await online(p))return {message:'账号窗口未运行'};
    const cfg=read(path.join(p.dir,'connection.json'));const r=await call(cfg,'xutu_status',{});
    if(!r.jobId)return {message:'本机服务已启动，浏览器桥 '+r.bridge};
    const {receipt}=await import('./common.mjs');const {result}=await receipt(cfg,r.jobId);
    return {message:'插件 '+(result.extensionVersion||'未知')+' · '+(result.session||result.status||'请在网页核对登录状态')+' · '+(result.account||result.actor||p.name)};
  }
  if(op==='setup'||op==='connect'){
    const result=setupClients();
    return {...result,message:result.registered?'已配置 mdy-workspace':result.reason};
  }
  if(op==='update')return {release:await checkUpdates()};
  throw Error('未知操作');
}
if(op==='stdio')await gateway(arg);
else if(op==='rpc-worker')await serve(arg);
else {try{console.log(JSON.stringify(await main()));}catch(e){
  if(op==='restart')console.error(e.message);
  else console.log(JSON.stringify({error:e.message}));
  process.exitCode=1;
}}
