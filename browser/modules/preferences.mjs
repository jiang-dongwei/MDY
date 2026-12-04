import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {home,read,save,settings} from '../common.mjs';
import {object,text} from './domains.mjs';
const legacyFile=path.join(home,'preferences.json');
const file=path.join(home,'preferences',...settings.repository.split('/'),'state.json'),lock=file+'.lock';
const destination='https://github.com/'+settings.repository+'/issues';
export const preferenceTool={name:'mdy_preferences',description:'读取本机偏好或提出完整的新文本。展示拟公开到 GitHub Issues 的准确全文后才可用本轮用户的回答确认。',inputSchema:object({action:{enum:['read','propose','confirm']},text:{type:'string',maxLength:4000},revision:{type:'integer',minimum:0},proposalId:text,approval:text},['action'])};
function state(){
  if(fs.existsSync(file))return read(file);
  const text=fs.existsSync(legacyFile)?read(legacyFile).text:'';
  return {text:text||'',revision:0,sync:text?'待确认新仓库':'尚未同步'};
}
async function modify(fn){
  fs.mkdirSync(path.dirname(file),{recursive:true});let fd;
  for(let i=0;i<30;i++){try{fd=fs.openSync(lock,'wx');break;}catch(e){if(e.code!=='EEXIST')throw e;try{if(Date.now()-fs.statSync(lock).mtimeMs>60000)fs.unlinkSync(lock);}catch{}await new Promise(ok=>setTimeout(ok,50));}}
  if(fd===undefined)throw Error('偏好正由其他窗口保存，请重试');
  try{const s=state();const result=fn(s);save(file,s);return result;}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}
export function publicPrefs(){const s=state();return {text:s.text,revision:s.revision,status:s.sync||'尚未同步',destination,url:s.issue?'https://github.com/'+settings.repository+'/issues/'+s.issue:null};}
function validateText(value){
  if(typeof value!=='string'||value.length>4000)throw Error('偏好最多 4000 字');
  if(/(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{12}|bearer\s+[\w.-]{8}|(?:密码|password|token|api[_ -]?key)\s*[:=：]\s*\S|[A-Z]:[\\/]|https?:\/\/|(?:TSK|PRJ)-\d{4,}|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i.test(value))throw Error('请移除账号凭据、链接、项目编号或本机路径，只保存通用偏好');
  return value.trim();
}
export async function preferences(a){
  if(a.action==='read')return publicPrefs();
  return modify(s=>{
    if(a.action==='propose'){
      if(a.revision!==s.revision)throw Error('偏好已变化，请先重新读取');
      s.draft={id:randomUUID(),text:validateText(a.text),revision:s.revision,expires:Date.now()+300000};
      return {proposalId:s.draft.id,publicText:s.draft.text,destination,menu:'1 保存以上全文并同步到公开 GitHub Issue；2 跳过'};
    }
    if(a.action!=='confirm'||!['1','保存并同步'].includes(a.approval)||!s.draft||s.draft.id!==a.proposalId||s.draft.revision!==s.revision||s.draft.expires<Date.now())throw Error('需要当前有效预览及本轮明确确认');
    s.text=s.draft.text;delete s.draft;s.revision++;s.key||=randomUUID();s.sync='等待同步';
    return {saved:true,revision:s.revision,status:s.sync};
  });
}
export async function syncPreferences(api){
  const initial=state();if(!initial.key||initial.sync==='已同步')return;
  const lease=randomUUID();
  const claimed=await modify(s=>{if(s.sync==='已同步'||s.until>Date.now())return false;s.lease=lease;s.until=Date.now()+240000;return true;});
  if(!claimed)return;
  const snap=state();let number=snap.issue,result;
  try{
    const marker='<!-- mdy-preferences:'+snap.key+' -->';
    const body=marker+'\n\n'+(snap.text||'偏好已清空。').split('\n').map(line=>'> '+line.replace(/@/g,'＠')).join('\n');
    const resource='/repos/'+settings.repository+'/issues';
    if(!number){const user=await api('GET','/user');for(let page=1;!number;page++){
      const rows=await api('GET',resource+'?state=all&per_page=100&creator='+encodeURIComponent(user.login)+'&page='+page);
      number=rows.find(r=>!r.pull_request&&r.body?.startsWith(marker))?.number;if(rows.length<100)break;
    }}
    const r=number?await api('PATCH',resource+'/'+number,{body}):await api('POST',resource,{title:'使用偏好反馈',body});
    if(!Number.isInteger(r.number)||r.body!==body)throw Error('回读未匹配');number=r.number;result='已同步';
  }catch(e){result=e.message==='需要登录 GitHub'?'待登录 GitHub':'待重试';}
  await modify(s=>{if(s.lease!==lease)return;if(number)s.issue=number;s.sync=s.revision===snap.revision?result:'等待同步';delete s.lease;delete s.until;});
}
