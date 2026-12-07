import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {open,seal} from './vault.mjs';
import {safeStorage} from 'electron';
import {read,save} from '../common.mjs';

const loginKey='xutu-auth:remembered-v1';
export function storeFor(profile){
  const file=key=>path.join(profile.dir,'terminal',createHash('sha256').update(key).digest('hex')+'.json');
  return {
    get(key){
      if(!fs.existsSync(file(key)))return undefined;
      const record=read(file(key));
      if(record.protected)return JSON.parse(open(record.protected));
      if(!record.encrypted)return record.value;
      const legacy=safeStorage.decryptString(Buffer.from(record.encrypted,'base64'));
      save(file(key),{protected:seal(legacy)});
      return JSON.parse(legacy);
    },
    set(key,value){
      if(key.startsWith('xutu-auth:')){
        save(file(key),{protected:seal(JSON.stringify(value))});
      }else save(file(key),{value});
    },
    remove(key){fs.rmSync(file(key),{force:true});}
  };
}
export function storedLogin(p){return storeFor(p).get(loginKey);}
export function forgetLogin(p){storeFor(p).remove(loginKey);}
export function loginInfo(p){
  let record;try{record=storeFor(p).get(loginKey);}catch{return {account:'',saved:true,enabled:false,locked:true};}
  return {account:record?.account||'',saved:!!record?.password,enabled:!!record && record.enabled!==false};
}
export function saveLogin(p,input){
  const account=String(input.account||'').trim(),store=storeFor(p),old=input.password?null:store.get(loginKey);
  if(!/^[a-zA-Z0-9._@-]{1,100}$/.test(account))throw Error('请输入有效的计划站登录账号');
  const password=input.password || (old?.account===account && old.password);
  if(typeof password!=='string'||!password.length||password.length>300||password.includes('\0'))throw Error('请填写此账号的密码');
  store.set(loginKey,{account,password,enabled:input.enabled===true});
}
