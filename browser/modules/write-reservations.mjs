import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {home,read,save} from '../common.mjs';
import {writeStatus} from '../bridge.mjs';

// Shared by all mdy-workspace gateway processes using the same installation.
// All filesystem operations within the exclusive section are synchronous. An
// interrupted section fails closed rather than allowing an ambiguous write.
export function reservations(folder=path.join(home,'workspace-writes')){
 const mutex=path.join(folder,'reservation.lock'),file=path.join(folder,'reservations.json');
 function change(update){
  fs.mkdirSync(folder,{recursive:true});
  let fd;
  const wait=new Int32Array(new SharedArrayBuffer(4));
  const deadline=Date.now()+120;
  while(fd===undefined){
   try{fd=fs.openSync(mutex,'wx');}
   catch(error){
    if(error.code!=='EEXIST')throw error;
    if(Date.now()>=deadline)throw Error('写入协调状态暂不可用；不会派发。请稍后核对本机记录。');
    Atomics.wait(wait,0,0,10);
   }
  }
  try{
   const rows=fs.existsSync(file)?read(file):[];
   const result=update(rows);
   if(result.changed)save(file,rows);
   return result.value;
  }finally{fs.closeSync(fd);fs.unlinkSync(mutex);}
 }
 return {
  reserve(row){return change(rows=>{
   const wildcard=createHash('sha256').update('*').digest('hex');
   const keys=row.keys.map(key=>createHash('sha256').update(key).digest('hex'));
   const block=rows.find(other=>other.accountId===row.accountId||other.keys.includes(wildcard)||keys.includes(wildcard)||other.keys.some(k=>keys.includes(k)));
   if(block)return {value:block};
   rows.push({...row,keys});return {changed:true};
  });},
  release(accountId,jobId){return change(rows=>{
   const at=rows.findIndex(row=>row.accountId===accountId&&row.jobId===jobId);
   if(at===-1)return {};
   rows.splice(at,1);return {changed:true};
  });},
  swap(accountId,jobId,relayId){return change(rows=>{
   const row=rows.find(row=>row.accountId===accountId&&row.jobId===jobId);
   if(!row)return {};
   row.jobId=relayId;return {changed:true};
  });},
  settle(accountId,receipt){
   if(receipt.status!=='completed'||receipt.kind!=='execute'||!receipt.result)return false;
   if(!['success','no_change','pending','not_executed','stopped'].includes(writeStatus(receipt.result))&&receipt.historyResolved!==true)return false;
   this.release(accountId,receipt.id);return true;
  },
  find(accountId,jobId){return change(rows=>({value:rows.find(row=>row.accountId===accountId&&row.jobId===jobId)}));}
 };
}