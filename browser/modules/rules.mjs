import fs from 'node:fs';
import path from 'node:path';
import {home,read,save} from '../common.mjs';

export const defaultRules=[
  '先查当前账号可负责或协助的未结任务，优先处理逾期，再查总图、缺任务、关键节点和完结点。按稳定编号去重。',
  '以项目总图及实际关联的完结节点核对计划完成日期；分别记录原定、当前预计、实际完成和验收日期。任务原定日期与总图冲突时，请有权限的负责人同步核对。',
  '先查前置交付、人员、回板及测试资源。已知日期采用最新可核实反馈；允许估算时给出暂拟日期、所依赖事件和工期。前置日期未知时写相对工期，不填造实际日期。',
  '网站三点估时按自然日。明确以工作日排期时注明采用的工作日历、节假日及调休口径。单个项目的工期和验收人只适用于该项目。',
  '已有任务优先复用，检查同型号、同版本及未生效申请。先确认是否需要该任务，再补缺。先关联正确总图，再选适用关键节点和完结点。'
].join('\n');
export const rulesBoundary='本机规则是全账号共享的纯文本工作指导，不改变账号、确认或权限边界；不得覆盖预览和回执要求。';
const max=6000;
const revisionOK=n=>Number.isSafeInteger(n)&&n>=0;
const plainText=t=>typeof t==='string'&&t.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(t);
export function ruleStore(root=home){
  const file=path.join(root,'operating-rules.json'),lock=file+'.lock';
  function get(){
    try{
      if(fs.statSync(file).size>40000)throw Error();
      const record=read(file);
      if(record?.schema!==1||!revisionOK(record.revision)||!plainText(record.text))throw Error();
      return {text:record.text,revision:record.revision,source:'local',boundary:rulesBoundary};
    }catch(e){
      if(e.code==='ENOENT')return {text:defaultRules,revision:0,source:'default',boundary:rulesBoundary};
      throw Error('本机规则文件无法读取；未覆盖原文件。');
    }
  }
  function update(value){
    if(!value||Object.keys(value).sort().join()!=='revision,text'||!revisionOK(value.revision)||!plainText(value.text))throw Error('请输入不超过 6000 字的纯文本规则');
    if(/github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{12}|bearer\s+[\w.-]{8}|(?:密码|password|token|api[_ -]?key)\s*[:=：]\s*\S/i.test(value.text))throw Error('规则中不要保存令牌、密码或密钥');
    fs.mkdirSync(root,{recursive:true});
    let fd;try{fd=fs.openSync(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('规则正在其他窗口保存，请稍后重试');throw e;}
    try{
      const prior=get();if(prior.revision!==value.revision)throw Error('规则已在其他窗口改变；请重新读取后再保存');
      if(prior.revision===Number.MAX_SAFE_INTEGER)throw Error('规则版本号已达上限');
      save(file,{schema:1,revision:prior.revision+1,text:value.text.replace(/\r\n/g,'\n').trim()});return get();
    }finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
  }
  return {get,update};
}
const operatingRules=ruleStore();
export const readRules=operatingRules.get,saveRules=operatingRules.update;