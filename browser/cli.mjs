import path from 'node:path';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {here,home,profiles,profile,createProfile,read,rpc,call} from './common.mjs';
import {checkUpdates} from './updates.mjs';
import {setupClients} from './client-setup.mjs';
import {gateway} from './gateway.mjs';
import {serve} from './modules/service.mjs';
const [op,arg]=process.argv.slice(2);
function detached(file,args) {
  const child=spawn(file,args,{detached:true,windowsHide:true,stdio:'ignore'});child.unref();
}
async function online(p) {
  try{const cfg=read(path.join(p.dir,'connection.json'));return (await rpc(cfg,'initialize',{},600)).serverInfo.name==='xutu-terminal';}catch{return false;}
}
async function main(){
  if(op==='launch'){
    let p=profiles().sort((a,b)=>a.slot-b.slot)[0];
    if(!p){try{p=createProfile('账号 1',1);}catch(e){p=profiles()[0];if(!p)throw e;}}
    const chosen=path.join(home,'active-profile.json');
    if(fs.existsSync(chosen)){const preferred=profiles().find(a=>a.id===read(chosen).id);if(preferred)p=preferred;}
    const restart=path.join(home,'restart-accounts.json'),args=['--launch-group'];
    if(fs.existsSync(restart)){const saved=read(restart);p=profile(saved.active);args.push('--restore='+saved.others.join(','));fs.rmSync(restart);}
    if(process.env.MDY_QA_HIDDEN==='1'&&path.basename(home).startsWith('mdy-browser-qa-'))args.push('--smoke');
    detached(path.resolve(here,'../engine/MDYWorkspace.exe'),[p.id,...args]);return {id:p.id};
  }
  if(op==='list')return {accounts:profiles().map(({id,name,slot})=>({id,name,slot}))};
  if(op==='add'){const {id,name}=createProfile(arg);return {id,name};}
  if(op==='open'){
    const p=profile(arg);if(await online(p))return {message:'该窗口已打开，请在任务栏选择计划站。'};
    const errorFile=path.join(p.dir,'last-error.json');fs.rmSync(errorFile,{force:true});
    detached(path.resolve(here,'../engine/MDYWorkspace.exe'),[path.join(here,'desktop'),arg]);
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
else {try{console.log(JSON.stringify(await main()));}catch(e){console.log(JSON.stringify({error:e.message}));process.exitCode=1;}}
