// Run with the pinned Electron executable. All windows stay hidden; the native
// save-dialog answer is substituted so the test never interacts with the desktop.
import {app,BrowserWindow,ipcMain,WebContentsView,session} from 'electron';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,mkdir,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {attachDownloads} from './desktop/downloads.mjs';

// Register readiness synchronously; Electron defers ready until ESM startup returns.
app.commandLine.appendSwitch('disable-gpu');
async function run(){
const root=await mkdtemp(path.join(os.tmpdir(),'mdy-download-smoke-'));
app.setPath('userData',root);
const desktop=fileURLToPath(new URL('./desktop/',import.meta.url));
const fixtures=path.join(root,'fixture-files');
const attachment='download fixture\n';
const fragment=Buffer.alloc(16384,97);
let port,sawCookie=false,launcher;
const server=createServer((req,res)=>{
  if(req.url==='/'){
    res.writeHead(200,{'Content-Type':'text/html','Set-Cookie':'smoke=fixture; SameSite=Strict'});
    res.end(`<a id="attachment" href="/attachment">Attachment</a><a id="slow" href="/slow">Slow</a><a id="broken" href="/broken">Broken</a>
      <a id="data" download="data.txt" href="data:text/plain,Data%20fixture">Data</a><a id="blob" download="blob.txt">Blob</a>
      <script>document.getElementById('blob').href=URL.createObjectURL(new Blob(['Blob fixture'],{type:'text/plain'}));</script>`);
    return;
  }
  if(req.url==='/attachment'){
    sawCookie=req.headers.cookie==='smoke=fixture';
    res.writeHead(sawCookie?200:401,{'Content-Disposition':'attachment; filename="attachment.txt"','Content-Type':'text/plain','Content-Length':Buffer.byteLength(attachment)});
    res.end(attachment);return;
  }
  if(req.url==='/slow'){
    res.writeHead(200,{'Content-Disposition':'attachment; filename="slow.txt"','Content-Type':'application/octet-stream','Content-Length':fragment.length*4});
    res.write(fragment);
    return;
  }
  if(req.url==='/broken'){
    res.writeHead(200,{'Content-Disposition':'attachment; filename="broken.txt"','Content-Type':'application/octet-stream','Content-Length':fragment.length});
    res.end(fragment);return;
  }
  res.writeHead(404);res.end();
});
const webPreferences={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true};
const windows=[];
async function until(fn,message){
  const end=Date.now()+8000;
  while(Date.now()<end){const value=await fn();if(value)return value;await sleep(40);}
  throw Error('Timed out: '+message);
}
function downloadsPane(){return launcher.webContents.executeJavaScript('document.getElementById("body").innerText');}
function click(tab,id){return tab.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(id)}).click()`,true);}

let manager,exit=0;
try{
  await app.whenReady();
  await mkdir(fixtures);
  server.listen(0,'127.0.0.1');await once(server,'listening');port=server.address().port;
  const chrome=new BrowserWindow({show:false,webPreferences:{...webPreferences,preload:path.join(desktop,'preload.cjs')}});
  windows.push(chrome);launcher=chrome;
  const other=new BrowserWindow({show:false,webPreferences});windows.push(other);
  const webSession=session.fromPartition('persist:download-smoke');
  const tabs=[1,2].map(()=>new WebContentsView({webPreferences:{...webPreferences,session:webSession}}));
  const unrelated=new WebContentsView({webPreferences:{...webPreferences,partition:'persist:other-profile'}});
  chrome.contentView.addChildView(tabs[0]);other.contentView.addChildView(unrelated);
  const snapshots=[],revealed=[];
  manager=attachDownloads(webSession,{owner:chrome,accept:wc=>tabs.some(t=>t.webContents===wc),send:rows=>{
    snapshots.push(rows);chrome.webContents.send('desk:downloads',rows);
  },reveal:file=>revealed.push(file)});
  let answer;
  webSession.on('will-download',(_event,item)=>{
    assert.equal(item.getSaveDialogOptions().title,'保存下载文件');
    assert.equal(item.getSavePath(),''); // The real integration must not skip the native dialog.
    item.setSavePath(answer);
  });
  unrelated.webContents.session.on('will-download',event=>event.preventDefault());
  const railPath=path.join(desktop,'rail.html');
  const model={tabs:[],captionHeight:30,toolbarHeight:82};
  ipcMain.handle('desk:action',(event,op,value)=>{
    assert.equal(event.sender,chrome.webContents);
    switch(op){
      case 'state':return model;
      case 'panel':chrome.webContents.send('desk:panel',value);break;
      case 'downloads':return manager.list();
      case 'revealDownload':return manager.reveal(value);
      case 'cancelDownload':return manager.cancel(value);
      case 'resizePanel':break;
      default:throw Error('Unknown smoke action: '+op);
    }
  });
  await chrome.loadFile(railPath,{query:{panel:'1'}});
  await click(chrome,'downloadsKey');
  assert.match(await until(async()=>{const text=await downloadsPane();return /没有下载记录/.test(text)&&text;},'empty UI'),/没有下载记录/);
  const base='http://127.0.0.1:'+port;
  await Promise.all([...tabs,unrelated].map(view=>view.webContents.loadURL(base)));
  assert.equal(await tabs[0].webContents.executeJavaScript('typeof window.desk'),'undefined');

  async function completed(tab,id,filename,contents){
    answer=path.join(fixtures,filename);await click(tab,id);
    await until(()=>manager.list().find(row=>row.name===filename&&row.state==='completed'),filename+' completion');
    assert.equal(await readFile(answer,'utf8'),contents);
  }
  await completed(tabs[0],'attachment','renamed.txt',attachment);
  assert.equal(sawCookie,true);
  await until(async()=>/已保存到.*renamed.txt/.test(await downloadsPane()),'saved location in UI');
  await chrome.webContents.executeJavaScript("[...document.querySelectorAll('.download-row button')].find(b=>!b.hidden).click()");
  await until(()=>revealed.length,'folder action');
  assert.deepEqual(revealed,[answer]);

  // Changing the visible tab and using a separate browser partition do not reset or share the first receipt.
  chrome.contentView.removeChildView(tabs[0]);chrome.contentView.addChildView(tabs[1]);
  const first=manager.list()[0];
  await click(unrelated,'data');
  await completed(tabs[1],'blob','blob-local.txt','Blob fixture');
  await completed(tabs[1],'data','data-local.txt','Data fixture');
  assert.deepEqual(manager.list().at(-1),first);
  assert.equal(manager.list().length,3);

  answer=path.join(fixtures,'slow-local.txt');await click(tabs[1],'slow');
  await until(async()=>/下载中/.test(await downloadsPane())&&chrome.webContents.executeJavaScript("!!document.querySelector('progress:not([hidden])')"),'progress in UI');
  await chrome.webContents.executeJavaScript("[...document.querySelectorAll('.download-row button')].find(b=>!b.hidden&&b.textContent==='取消下载').click()");
  const cancelled=await until(()=>manager.list().find(row=>row.name==='slow-local.txt'&&row.state==='cancelled'),'download cancellation');
  await until(async()=>/已取消/.test(await downloadsPane()),'cancellation in UI');
  await assert.rejects(manager.reveal(cancelled.id),/没有可显示/);

  answer=path.join(fixtures,'renamed.txt','broken-local.txt');await click(tabs[1],'broken');
  await until(()=>manager.list().find(row=>row.name==='broken-local.txt'&&['interrupted','failed'].includes(row.state)),'unwritable save location');
  await until(async()=>/下载(?:暂时)?中断。/.test(await downloadsPane()),'failure in UI');
  assert.doesNotMatch(JSON.stringify(snapshots),/127\.0\.0\.1|smoke=fixture/);
  assert.equal(windows.every(win=>!win.isVisible()),true);
  process.stdout.write('Electron web download smoke passed: authenticated HTTP attachment, blob, data, progress, cancel, failure, save path, folder action, and profile/tab isolation.\n');
}catch(error){
  exit=1;console.error(error);
}finally{
  manager?.dispose();server.closeAllConnections();server.close();
  for(const win of windows)win.destroy();
  // Cleanup can be deferred by Chromium's profile handles on Windows.
  await rm(root,{recursive:true,force:true,maxRetries:2,retryDelay:50}).catch(()=>{});
  app.exit(exit);
}
}
run().catch(error=>{console.error(error);app.exit(1);});