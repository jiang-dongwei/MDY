import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {home,read,save,settings} from '../common.mjs';
import {object,text} from './domains.mjs';
import {defaultTemplateURL,templateURL} from './template-url.mjs';
const legacyFile=path.join(home,'preferences.json');
const scopedLegacy=path.join(home,'preferences',...settings.repository.split('/'),'state.json');
const file=path.join(home,'personal-preferences.json'),lock=file+'.lock';
export const defaultPreference='需要我选择或确认时，请列出最短的数字选项。即使只有一个选项，也支持我回复 1 执行。数字只对应当前对话里最近一个未回答的选项。';
const destination='仅本机',localNotice='个人偏好仅保存在本机，不会上传。';
export const preferenceTool={name:'mdy_preferences',description:'读取本机个人偏好或提出完整的新文本。全局操作规则与个人偏好分开，由用户在浏览器「规则」编辑。展示偏好全文及仅保存到本机的说明后，用本轮数字确认保存。个人偏好不会上传。',inputSchema:object({action:{enum:['read','propose','confirm']},text:{type:'string',maxLength:4000},share:{type:'boolean',deprecated:true,description:'仅兼容旧客户端；此参数已失效，偏好不会上传。'},revision:{type:'integer',minimum:0},proposalId:text,approval:text},['action'])};
const validRevision=n=>Number.isSafeInteger(n)&&n>=0;
function stored(){
  const source=[file,scopedLegacy,legacyFile].find(f=>fs.existsSync(f));
  return {source,record:source?read(source)??{}:{}};
}
function state(record){
  return {...record,text:typeof record.text==='string'?record.text:defaultPreference,
    revision:validRevision(record.revision)?record.revision:0};
}
const localView=({text,revision,templatePlanURL})=>({text,revision,destination,templatePlanURL:templatePlanURL===undefined?defaultTemplateURL:templateURL(templatePlanURL)});
function writeLocal(s){
  // Keep old records and Issue identifiers intact, but disable sharing even if 0.9.14 is restored.
  s.repository??=settings.repository;
  s.share=false;s.sync=destination;
  if(s.draft?.share===true)s.draft={...s.draft,share:false};
  save(file,s);
}
async function withLock(fn){
  fs.mkdirSync(path.dirname(file),{recursive:true});let fd;
  for(let i=0;i<30;i++){try{fd=fs.openSync(lock,'wx');break;}catch(e){if(e.code!=='EEXIST')throw e;try{if(Date.now()-fs.statSync(lock).mtimeMs>60000)fs.unlinkSync(lock);}catch{}await new Promise(ok=>setTimeout(ok,50));}}
  if(fd===undefined)throw Error('偏好正由其他窗口保存，请重试');
  try{return fn();}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}
const needsMigration=({source,record})=>source&&(source!==file||record.share!==false||record.sync!==destination||record.draft?.share===true||typeof record.text!=='string'||!validRevision(record.revision));
export async function readPreferences(){
  const snapshot=stored();
  if(!needsMigration(snapshot))return localView(state(snapshot.record));
  return withLock(()=>{
    const latest=stored(),s=state(latest.record);
    if(needsMigration(latest))writeLocal(s);
    return localView(s);
  });
}
function modify(fn){
  return withLock(()=>{
    const s=state(stored().record),result=fn(s);writeLocal(s);return result;
  });
}
function validateText(value){
  if(typeof value!=='string'||!value.trim()||value.length>4000)throw Error('请保留至少一条个人偏好，最多 4000 字');
  if(/(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{12}|bearer\s+[\w.-]{8}|(?:密码|password|token|api[_ -]?key)\s*[:=：]\s*\S|[A-Z]:[\\/]|https?:\/\/|(?:TSK|PRJ)-\d{4,}|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i.test(value))throw Error('请移除账号凭据、链接、项目编号或本机路径，只写个人习惯');
  return value.trim();
}
function checkRevision(s,revision){if(revision!==s.revision)throw Error('偏好已变化，请先重新读取');}
function writeText(s,text){
  if(s.revision===Number.MAX_SAFE_INTEGER)throw Error('偏好版本号已达上限');
  s.text=text;s.revision++;delete s.draft;
}
export function savePreferences({text,revision,templatePlanURL}){
  return modify(s=>{
    checkRevision(s,revision);writeText(s,validateText(text));
    if(templatePlanURL!==undefined)s.templatePlanURL=templateURL(templatePlanURL);
    return localView(s);
  });
}
export async function preferences(a){
  const notice=a.share===true?'旧版共享选项（share=true）已忽略。'+localNotice:localNotice;
  if(a.action==='read'){
    const saved=await readPreferences();return a.share===true?{...saved,notice}:saved;
  }
  return modify(s=>{
    if(a.action==='propose'){
      checkRevision(s,a.revision);
      s.draft={id:randomUUID(),text:validateText(a.text),revision:s.revision,expires:Date.now()+300000};
      return {proposalId:s.draft.id,text:s.draft.text,destination,menu:'1 保存以上个人偏好到本机；2 跳过',notice};
    }
    if(a.action!=='confirm'||a.approval!=='1'||!s.draft||typeof s.draft.id!=='string'||s.draft.id!==a.proposalId||s.draft.revision!==s.revision||typeof s.draft.text!=='string'||!Number.isFinite(s.draft.expires)||s.draft.expires<=Date.now())throw Error('需要当前有效预览及本轮数字确认（1：仅保存到本机）');
    writeText(s,s.draft.text);
    return {saved:true,revision:s.revision,destination,notice};
  });
}