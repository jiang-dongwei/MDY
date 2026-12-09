import fs from 'node:fs';
import path from 'node:path';
import {home,read,save} from '../common.mjs';

const defaults=JSON.parse(fs.readFileSync(new URL('./rules-defaults.json',import.meta.url),'utf8'));
export const ruleLabels={identity:'账号核验',permissions:'网站权限',confirmation:'预览与确认',review:'审核与回执',batching:'分批与依赖',routing:'MCP 与官方 API',schedule:'排期与业务习惯',browser:'浏览器使用',workspace:'工作台查询',drawing:'制图指导',custom:'旧版自定义规则'};
const seed=Object.fromEntries(Object.entries(defaults.sections).map(([key,lines])=>[key,lines.join('\n')]));
seed.drawing??='先读网站制图模型和当前图；保留已核实的节点、依赖与实际日期，预览再变更。';
seed.custom='';
export const defaultRules=seed.schedule;
export const rulesBoundary='本机规则是全账号共享的纯文本指导，不改变账号、确认或权限边界。不能授权、跳过核验或自动批准；官网与程序仍检查权限、身份、版本、确认及回执。';
export const rulesPrecedence='可调整的工作方式：个人偏好优先，本机全局规则补足未指定事项。例如偏好要求显示 YYYY-MM-DD 时，不采用全局规则里的其他显示格式。两者均不能改变官网权限或跳过必要确认。';
const validRev=n=>Number.isSafeInteger(n)&&n>=0;
const validText=(t,max=6000)=>typeof t==='string'&&t.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(t);
const limit=key=>key==='drawing'?12000:6000;
const secret=/github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{12}|bearer\s+[\w.-]{8}|(?:密码|password|token|api[_ -]?key)\s*[:=：]\s*\S/i;

export function ruleStore(root=home){
 const file=path.join(root,'operating-rules.json'),lock=file+'.lock';
 function load(){
  try{
   if(fs.statSync(file).size>400000)throw Error();
   const r=read(file);
   if(r?.schema===1&&validRev(r.revision)&&validText(r.text))return {upgrade:true,record:{schema:2,defaultsVersion:defaults.version,revision:r.revision,sections:{...seed,schedule:'',custom:r.text}}};
   if(r?.schema===2&&validRev(r.revision)&&Number.isInteger(r.defaultsVersion)&&r.sections&&Object.entries(r.sections).every(([k,t])=>validText(t,limit(k)))){
    if(Object.keys(seed).some(k=>!Object.hasOwn(r.sections,k)))return {upgrade:true,record:{...r,sections:{...seed,...r.sections}}};
    return {record:r};
   }
   throw Error();
  }catch(e){if(e.code==='ENOENT')return {upgrade:true,record:{schema:2,defaultsVersion:defaults.version,revision:0,sections:{...seed}}};throw Error('本机规则文件无法读取；未覆盖原文件。');}
 }
 function locked(fn){
  fs.mkdirSync(root,{recursive:true});let fd;
  try{fd=fs.openSync(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('规则正在其他窗口保存，请稍后重试');throw e;}
  try{return fn();}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
 }
 const view=r=>({text:r.sections.custom||r.sections.schedule,sections:r.sections,revision:r.revision,defaultsVersion:r.defaultsVersion,source:'local',boundary:rulesBoundary,precedence:rulesPrecedence});
 function get(){const initial=load();if(!initial.upgrade)return view(initial.record);
  return locked(()=>{const latest=load();if(latest.upgrade)save(file,latest.record);return view(latest.record);});}
 function update(value){
  const key=value?.section??(load().record.sections.custom?'custom':'schedule');
  if(!value||Object.keys(value).some(k=>!['section','revision','text'].includes(k))||!Object.hasOwn(seed,key)||!validRev(value.revision)||!validText(value.text,limit(key)))throw Error(`请输入不超过 ${limit(key)} 字的纯文本规则`);
  if(secret.test(value.text))throw Error('规则中不要保存令牌、密码或密钥');
  return locked(()=>{const {record}=load();if(record.revision!==value.revision)throw Error('规则已在其他窗口改变；请重新读取后再保存');
   if(record.revision===Number.MAX_SAFE_INTEGER)throw Error('规则版本号已达上限');
   record.sections[key]=value.text.replace(/\r\n/g,'\n').trim();record.revision++;save(file,record);return view(record);});
 }
 return {get,update};
}
const store=ruleStore();
export const readRules=store.get,saveRules=store.update;