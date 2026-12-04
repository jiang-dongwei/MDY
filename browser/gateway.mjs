import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {spawn} from 'node:child_process';
import {home} from './common.mjs';

export async function gateway(scope){
  const pointer=path.join(home,'current');
  const current=()=>{const v=fs.readFileSync(pointer,'utf8').trim();if(!/^\d+\.\d+\.\d+$/.test(v))throw Error('版本编号无效');return v;};
  let worker=null,version='',announced=current(),waiting,initialized=false;
  const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
  function notice(){try{const v=current();if(initialized&&announced!==v){announced=v;send({jsonrpc:'2.0',method:'notifications/tools/list_changed'});}}catch{}}
  fs.watchFile(pointer,{interval:400,persistent:false},notice);
  function start(v){
    worker?.stdin.end();const dir=path.join(home,'versions',v);
    const child=spawn(path.join(dir,'runtime/node.exe'),[path.join(dir,'browser/cli.mjs'),'rpc-worker',scope],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    worker=child;version=v;
    const failed=()=>{if(worker!==child)return;worker=null;if(waiting){waiting.reject(Error('后台模块已退出，未重放本次操作'));waiting=null;}};
    child.once('exit',failed);child.once('error',failed);child.stdin.on('error',failed);
    readline.createInterface({input:child.stdout}).on('line',line=>{if(worker===child&&waiting){const next=waiting;waiting=null;try{next.resolve(JSON.parse(line));}catch(e){next.reject(e);}}});
  }
  try{
    for await(const line of readline.createInterface({input:process.stdin})){
      let q;try{q=JSON.parse(line);if(q.id===undefined)continue;
        const v=current();if(!worker||v!==version)start(v);
        const r=await new Promise((resolve,reject)=>{waiting={resolve,reject};worker.stdin.write(line+'\n');});
        if(q.method==='initialize'){initialized=true;announced=v;}
        send(r);notice();
      }catch(e){if(q?.id!==undefined)send({jsonrpc:'2.0',id:q.id,error:{code:-32000,message:e.message}});}
    }
  }finally{fs.unwatchFile(pointer,notice);worker?.stdin.end();}
}
