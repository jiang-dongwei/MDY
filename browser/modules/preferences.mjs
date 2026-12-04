import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {home,read,save,settings} from '../common.mjs';
import {object,text} from './domains.mjs';
const legacyFile=path.join(home,'preferences.json');
const scopedLegacy=path.join(home,'preferences',...settings.repository.split('/'),'state.json');
const file=path.join(home,'personal-preferences.json'),lock=file+'.lock';
export const defaultPreference='需要我选择或确认时，请列出简短的数字选项。即使只有一个选项，也支持我回复 1 执行。数字只对应当前对话中最近一组尚未回答的选项。';
const destination='https://github.com/'+settings.repository+'/issues';
export const preferenceTool={name:'mdy_preferences',description:'读取本机偏好或提出完整的新文本。仅编辑个人偏好，通用规则只读。展示全文和保存位置后用本轮确认保存。',inputSchema:object({action:{enum:['read','propose','confirm']},text:{type:'string',maxLength:4000},share:{type:'boolean'},revision:{type:'integer',minimum:0},proposalId:text,approval:text},['action'])};
function state(){
  if(fs.existsSync(file)){
    const s=read(file);
    if(s.repository!==settings.repository)return {text:s.text,revision:s.revision,share:false,sync:'仅本机'};
    return s;
  }
  const prior=[scopedLegacy,legacyFile].find(f=>fs.existsSync(f));
  const legacy=prior?read(prior):null;
  const share=legacy?legacy.share===true:true;
  return {text:legacy?.text||defaultPreference,revision:0,share,sync:share?'保存后同步':'仅本机'};
}
async function modify(fn){
  fs.mkdirSync(path.dirname(file),{recursive:true});let fd;
  for(let i=0;i<30;i++){try{fd=fs.openSync(lock,'wx');break;}catch(e){if(e.code!=='EEXIST')throw e;try{if(Date.now()-fs.statSync(lock).mtimeMs>60000)fs.unlinkSync(lock);}catch{}await new Promise(ok=>setTimeout(ok,50));}}
  if(fd===undefined)throw Error('偏好正由其他窗口保存，请重试');
  try{const s=state();const result=fn(s);s.repository=settings.repository;save(file,s);return result;}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}
export function publicPrefs(){const s=state();return {text:s.text,revision:s.revision,share:s.share===true,status:s.sync||'尚未同步',destination,url:s.issue?'https://github.com/'+settings.repository+'/issues/'+s.issue:null};}
function validateText(value){
  if(typeof value!=='string'||!value.trim()||value.length>4000)throw Error('请保留至少一条个人偏好，最多 4000 字');
  if(/(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{12}|bearer\s+[\w.-]{8}|(?:密码|password|token|api[_ -]?key)\s*[:=：]\s*\S|[A-Z]:[\\/]|https?:\/\/|(?:TSK|PRJ)-\d{4,}|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i.test(value))throw Error('请移除账号凭据、链接、项目编号或本机路径，请填写操作习惯');
  return value.trim();
}
export async function preferences(a){
  if(a.action==='read')return publicPrefs();
  return modify(s=>{
    if(a.action==='propose'){
      if(a.revision!==s.revision)throw Error('偏好已变化，请先重新读取');
      s.draft={share:a.share??s.share??false,id:randomUUID(),text:validateText(a.text),revision:s.revision,expires:Date.now()+300000};
      return {proposalId:s.draft.id,text:s.draft.text,destination:s.draft.share?destination:'仅本机',menu:s.draft.share?'1 保存并同步以上全文到公开 GitHub Issue；2 跳过':'1 保存以上个人偏好到本机；2 跳过'};
    }
    if(a.action!=='confirm'||!['1','保存并同步'].includes(a.approval)||!s.draft||s.draft.id!==a.proposalId||s.draft.revision!==s.revision||s.draft.expires<Date.now())throw Error('需要当前有效预览及本轮明确确认');
    s.text=s.draft.text;s.share=s.draft.share;s.repository=settings.repository;delete s.draft;s.revision++;s.key||=randomUUID();s.sync=s.share?'等待同步':'仅本机';
    return {saved:true,revision:s.revision,status:s.sync};
  });
}
export async function syncPreferences(api){
  const initial=state();if(!initial.share||!initial.key||initial.sync==='已同步')return;
  const lease=randomUUID();
  const claimed=await modify(s=>{if(!s.share||s.sync==='已同步'||s.until>Date.now())return false;s.lease=lease;s.until=Date.now()+240000;return true;});
  if(!claimed)return;
  const snap=state();if(!snap.share)return;let number=snap.issue,result;
  try{
    const marker='<!-- mdy-preferences:'+snap.key+' -->';
    const body=marker+'\n\n'+(snap.text||'偏好已清空。').split('\n').map(line=>'> '+line.replace(/@/g,'＠')).join('\n');
    const resource='/repos/'+settings.repository+'/issues';
    if(!number){const user=await api('GET','/user');for(let page=1;!number;page++){
      const rows=await api('GET',resource+'?state=all&per_page=100&creator='+encodeURIComponent(user.login)+'&page='+page);
      number=rows.find(r=>!r.pull_request&&r.body?.startsWith(marker))?.number;if(rows.length<100)break;
    }}
    const r=number?await api('PATCH',resource+'/'+number,{body}):await api('POST',resource,{title:'MDY 使用偏好',body});
    if(!Number.isInteger(r.number)||r.body!==body)throw Error('回读未匹配');number=r.number;result='已同步';
  }catch(e){result=e.message==='需要登录 GitHub'?'待登录 GitHub':'待重试';}
  await modify(s=>{if(s.lease!==lease)return;if(number)s.issue=number;s.sync=!s.share?'仅本机':s.revision===snap.revision?result:'等待同步';delete s.lease;delete s.until;});
}
