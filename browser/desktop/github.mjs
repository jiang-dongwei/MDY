import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {open,seal} from './vault.mjs';
import {home,read,save,settings} from '../common.mjs';
const file=path.join(home,'preferences',...settings.repository.split('/'),'auth.json');
const feedbackFile=path.join(home,'feedback',...settings.repository.split('/'),'auth.json');
export function setToken(token){
  if(typeof token!=='string'||!token.trim())throw Error('请填写 GitHub 访问令牌，Windows 凭据保护须可用');
  save(file,{sealed:seal(token.trim())});
}
const authRequired=()=>Object.assign(Error('需要登录 GitHub'),{code:'GITHUB_AUTH_REQUIRED'});
async function client(tokenFile,useCLI,ignoreEnvTokens=true){
  let token;
  try{
    if(tokenFile&&fs.existsSync(tokenFile))token=open(read(tokenFile).sealed);
    else if(useCLI){
      const env=ignoreEnvTokens?Object.fromEntries(Object.entries(process.env).filter(([key])=>!['GH_TOKEN','GITHUB_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN'].includes(key.toUpperCase()))):process.env;
      token=(await promisify(execFile)('gh',['auth','token','--hostname','github.com'],{windowsHide:true,timeout:4000,env})).stdout.trim();
    }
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
export const githubClient=()=>client(file,true,false);
export async function github(method,route,data){return (await githubClient())(method,route,data);}
// Feedback may reuse the signed-in CLI account, but only after user authorization
// for this purpose; the preferences-only credential is not read here.
export const issueClient=(mode='token')=>client(mode==='cli'?null:feedbackFile,mode==='cli'||mode==='manual');
export async function setIssueToken(token){
  if(typeof token!=='string'||!token.trim()||token.length>2048||/\s/.test(token.trim()))throw Error('请输入有效的 GitHub 访问令牌');
  token=token.trim();
  const identity=await withToken(token)('GET','/user');
  if(typeof identity?.login!=='string'||!identity.login)throw Error('GitHub 身份未核验');
  save(feedbackFile,{sealed:seal(token)});
}
export const clearIssueToken=()=>fs.rmSync(feedbackFile,{force:true});
