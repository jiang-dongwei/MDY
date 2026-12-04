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
const authRequired=()=>Object.assign(Error('需要登录 GitHub'),{code:'GITHUB_AUTH_REQUIRED'});
async function githubClient(){
  let token;
  try{
    if(fs.existsSync(file))token=open(read(file).sealed);
    else token=(await promisify(execFile)('gh',['auth','token','--hostname','github.com'],{windowsHide:true,timeout:4000})).stdout.trim();
  }catch{throw authRequired();}
  if(!token)throw authRequired();
  return withToken(token);
}
function withToken(token){
  return async (method,route,data)=>{
    const res=await fetch('https://api.github.com'+route,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'MDY-Workspace'},redirect:'error',signal:AbortSignal.timeout(12000),...(data?{body:JSON.stringify(data)}:{})});
    if(!res.ok)throw Object.assign(res.status===401?authRequired():Error('同步失败'),{status:res.status});return res.json();
  };
}
export async function github(method,route,data){return (await githubClient())(method,route,data);}
