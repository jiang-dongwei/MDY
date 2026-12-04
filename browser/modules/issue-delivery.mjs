import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {home,read,save,settings} from '../common.mjs';
import {issueClient} from '../desktop/github.mjs';

export const destination=`https://github.com/${settings.repository}/issues`;
const resource=`/repos/${settings.repository}/issues`;
export const hash=value=>createHash('sha256').update(value).digest('hex');
export const marker=(kind,id)=>`<!-- mdy-${kind}:${id} -->`;
export const issueDraftUrl=({title,body})=>destination+'/new?'+new URLSearchParams({title,body});
export const authMissing=e=>e?.code==='GITHUB_AUTH_REQUIRED'||e?.status===401;
const refused=e=>[400,401,403,404,410,422,429].includes(e?.status);

export function issueLink(row){
  if(row?.pull_request||!Number.isSafeInteger(row?.number)||row.number<1)return null;
  const url=destination+'/'+row.number;
  return row.html_url===url?url:null;
}

export async function connectIssues(connect=issueClient){
  const api=await connect();
  const {login}=await api('GET','/user');
  if(typeof login!=='string'||!login)throw Error('GitHub 身份未核验');
  return api;
}

export async function publicIssueRead(method,route){
  if(method!=='GET'||!route.startsWith(resource+'?'))throw Error('仅允许核对公开 Issue');
  const res=await fetch('https://api.github.com'+route,{headers:{Accept:'application/vnd.github+json','User-Agent':'MDY-Workspace'},credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw Error('GitHub 回读失败');
  return res.json();
}

export async function findIssue(api,tag,matches,since){
  for(let page=1;page<=5;page++){
    const query=new URLSearchParams({state:'all',sort:'updated',direction:'desc',per_page:'100',page:String(page),...(since?{since:new Date(since).toISOString()}:{})});
    const rows=await api('GET',resource+'?'+query);
    if(!Array.isArray(rows))throw Error('GitHub 回读失败');
    const row=rows.find(r=>issueLink(r)&&typeof r.body==='string'&&r.body.endsWith('\n\n'+tag)&&matches(r));
    if(row)return issueLink(row);
    if(rows.length<100)return null;
  }
  throw Error('GitHub 回读未完成');
}

export async function findAutomaticIssue(api,draft,tag,since){
  const recent=await findIssue(api,tag,row=>row.title===draft.title&&row.body===draft.body,since);
  if(recent)return recent;
  // Include older reports without paging through an entire busy repository. The
  // recent direct listing also covers GitHub search indexing delay.
  const query=new URLSearchParams({q:`repo:${settings.repository} is:issue in:title "${draft.title}"`,per_page:'100'});
  const result=await api('GET','/search/issues?'+query);
  if(result?.incomplete_results!==false||!Array.isArray(result.items)||result.total_count>result.items.length)throw Error('GitHub 查重未完成');
  const row=result.items.find(r=>issueLink(r)&&r.title===draft.title&&r.body===draft.body);
  return row?issueLink(row):null;
}

export async function postIssue(api,draft){
  let result;
  try{result=await api('POST',resource,draft);}
  catch(e){return {status:authMissing(e)?'auth_required':refused(e)?'rejected':'unknown'};}
  if(!issueLink(result))return {status:'unknown'};
  try{
    const check=await api('GET',resource+'/'+result.number);
    const url=issueLink(check);
    if(url===issueLink(result)&&check.title===draft.title&&check.body===draft.body)return {status:'published',url,source:'api'};
  }catch{}
  return {status:'unknown',url:issueLink(result)};
}

// A short local lock coordinates the desktop, account windows and the MCP worker.
// No network work occurs under this lock. In-flight writes are recorded before POST.
export function issueStore(file){
  const lock=file+'.lock';
  const load=()=>fs.existsSync(file)?read(file):{};
  return {load,async update(fn){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    let fd;
    for(let i=0;i<40;i++){
      try{fd=fs.openSync(lock,'wx',0o600);break;}
      catch(e){
        if(e.code!=='EEXIST')throw e;
        try{if(Date.now()-fs.statSync(lock).mtimeMs>60000)fs.unlinkSync(lock);}catch{}
        await new Promise(done=>setTimeout(done,35));
      }
    }
    if(fd===undefined)throw Error('反馈状态正由其他窗口更新，请稍后重试');
    try{const state=load();const answer=fn(state);save(file,state);return answer;}
    finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
  }};
}

export const issueState=issueStore(path.join(home,'feedback',...settings.repository.split('/'),'state.json'));