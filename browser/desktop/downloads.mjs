import {randomUUID} from 'node:crypto';
import {stat} from 'node:fs/promises';
import path from 'node:path';

const allowedProtocols=new Set(['http:','https:','blob:','data:']);
const historyLimit=30;

function webDownload(item){
  try{return allowedProtocols.has(new URL(item.getURL()).protocol);}catch{return false;}
}

// The session owns the network request, filename suggestion, and save dialog.
// Keep only the UI projection in memory; never store the URL, headers or cookies.
export function attachDownloads(session,{owner,accept,send,reveal}){
  const entries=new Map(),live=new Map();
  let pending,disposed=false;
  function list(){return [...entries.values()].reverse().map(row=>({...row}));}
  function publish(){clearTimeout(pending);pending=null;if(!disposed)send(list());}
  function progress(){if(!disposed)pending??=setTimeout(publish,200);}
  function trimHistory(){
    let finished=0;
    for(const id of [...entries.keys()].reverse())if(!live.has(id)&&++finished>historyLimit)entries.delete(id);
  }
  function start(event,item,contents){
    if(!accept(contents)||!webDownload(item)){event.preventDefault();return;}
    item.setSaveDialogOptions({window:owner,title:'保存下载文件'});
    const id=randomUUID(),row={id,name:item.getFilename(),state:'choosing',received:0,total:0,savePath:''};
    entries.set(id,row);live.set(id,item);
    function readItem(){
      row.total=item.getTotalBytes();row.received=item.getReceivedBytes();
      const savePath=item.getSavePath();
      if(savePath&&path.isAbsolute(savePath)){row.savePath=savePath;row.name=path.basename(savePath);}
    }
    readItem();
    function update(_event,state){
      readItem();row.state=state==='interrupted'?'interrupted':row.savePath?'progressing':'choosing';
      progress();
    }
    item.on('updated',update);
    item.once('done',(_event,state)=>{
      item.removeListener('updated',update);
      readItem();live.delete(id);
      row.state=state==='completed'?'completed':state==='cancelled'?'cancelled':'failed';
      trimHistory();publish();
    });
    publish();
  }
  session.on('will-download',start);
  return {
    list,
    cancel(id){
      const item=live.get(id),row=entries.get(id);
      if(!item||row.state==='choosing')return;
      item.cancel();
    },
    async reveal(id){
      const row=entries.get(id);
      if(!row||row.state!=='completed'||!row.savePath)throw Error('没有可显示的已下载文件');
      const file=await stat(row.savePath).catch(()=>null);
      if(!file?.isFile())throw Error('找不到文件，可能已移动或删除');
      reveal(row.savePath);
    },
    dispose(){disposed=true;session.removeListener('will-download',start);clearTimeout(pending);}
  };
}