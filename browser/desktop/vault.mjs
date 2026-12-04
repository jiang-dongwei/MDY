import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {here} from '../common.mjs';

function crypt(action,input){
  const executable=path.resolve(here,'../MDYProtect.exe');
  const result=spawnSync(executable,[action],{input,encoding:'ascii',windowsHide:true,timeout:6000,maxBuffer:131072});
  if(result.status!==0||!result.stdout)throw Error('当前 Windows 用户无法读取或保存此凭据');
  return result.stdout;
}
export const seal=text=>crypt('seal',Buffer.from(text,'utf8').toString('base64'));
export const open=sealed=>Buffer.from(crypt('open',sealed),'base64').toString('utf8');
