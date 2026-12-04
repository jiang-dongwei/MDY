import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {open,seal} from './vault.mjs';
import {home,read,save,settings} from '../common.mjs';
const file=path.join(home,'preferences',...settings.repository.split('/'),'auth.json');
export function setToken(token){
  if(typeof token!=='string'||!token.trim())throw Error('请填写 GitHub 访问令牌，Windows 凭据保护须可用');
  save(file,{sealed:seal(token.trim())});
}
export async function github(method,route,data){
  let token;
  if(fs.existsSync(file))token=open(read(file).sealed);
  else try{token=(await promisify(execFile)('gh',['auth','token','--hostname','github.com'],{windowsHide:true,timeout:4000})).stdout.trim();}catch{throw Error('需要登录 GitHub');}
  const res=await fetch('https://api.github.com'+route,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'MDY-Workspace'},redirect:'error',signal:AbortSignal.timeout(12000),...(data?{body:JSON.stringify(data)}:{})});
  if(!res.ok)throw Error(res.status===401?'需要登录 GitHub':'同步失败');return res.json();
}
