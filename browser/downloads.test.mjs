import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';
import {attachDownloads} from './desktop/downloads.mjs';

class Item extends EventEmitter {
  constructor(url){super();this.url=url;this.saved='';this.received=0;this.total=100;this.cancelCalls=0;}
  getURL(){return this.url;}
  getFilename(){return 'suggested.txt';}
  getSavePath(){return this.saved;}
  getReceivedBytes(){return this.received;}
  getTotalBytes(){return this.total;}
  setSaveDialogOptions(options){this.options=options;}
  setSavePath(){assert.fail('The download must use the native save dialog');}
  cancel(){this.cancelCalls++;this.emit('done',{},'cancelled');}
}
function isolated(t){
  const owner={},webContents={},session=new EventEmitter(),updates=[],shown=[];
  const tracker=attachDownloads(session,{owner,accept:wc=>wc===webContents,send:rows=>updates.push(rows),reveal:location=>shown.push(location)});
  t.after(()=>tracker.dispose());
  function start(url='https://example.test/file?secret=download-token',sender=webContents){
    const item=new Item(url);let denied=false;
    session.emit('will-download',{preventDefault(){denied=true;}},item,sender);
    return {item,denied};
  }
  return {tracker,session,updates,shown,owner,start};
}

test('native save options; coalesced progress, renamed destination and private UI snapshots',async t=>{
  const {tracker,updates,owner,start}=isolated(t);
  const {item,denied}=start();
  assert.equal(denied,false);
  assert.deepEqual(item.options,{window:owner,title:'保存下载文件'});
  const [first]=tracker.list();
  assert.deepEqual(first,{id:first.id,name:'suggested.txt',state:'choosing',received:0,total:100,savePath:''});
  assert.doesNotMatch(JSON.stringify(updates),/https:|download-token/);
  item.saved=path.resolve('renamed.txt');item.received=25;
  item.emit('updated',{},'progressing');
  item.received=50;item.emit('updated',{},'progressing');
  assert.equal(updates.length,1);
  await sleep(240);
  assert.equal(updates.length,2);
  assert.deepEqual(updates[1][0],{...first,name:'renamed.txt',savePath:item.saved,received:50,state:'progressing'});
  item.received=100;item.emit('done',{},'completed');
  assert.equal(tracker.list()[0].state,'completed');
  assert.equal(item.listenerCount('updated'),0);
  first.name='changed in renderer';
  assert.equal(tracker.list()[0].name,'renamed.txt');
});

test('native-dialog cancellation, in-flight cancellation and interruption stay distinct',async t=>{
  const {tracker,start}=isolated(t);
  const {item:dialog}=start();
  tracker.cancel(tracker.list()[0].id);
  assert.equal(dialog.cancelCalls,0);
  dialog.emit('done',{},'cancelled');
  assert.equal(tracker.list()[0].state,'cancelled');
  const {item:partial}=start('blob:https://example.test/abcd');
  partial.saved=path.resolve('partial.csv');partial.total=0;
  partial.emit('updated',{},'progressing');
  tracker.cancel(tracker.list()[0].id);
  assert.equal(partial.cancelCalls,1);
  assert.equal(tracker.list()[0].state,'cancelled');
  const {item:broken}=start('data:text/plain,example');
  broken.emit('updated',{},'interrupted');
  assert.equal(tracker.list()[0].state,'interrupted');
  broken.emit('done',{},'interrupted');
  assert.equal(tracker.list()[0].state,'failed');
  await assert.rejects(tracker.reveal(tracker.list()[0].id),/没有可显示/);
});

test('only owned tabs and web download schemes are accepted; histories are separate and bounded',t=>{
  const first=isolated(t),second=isolated(t);
  assert.equal(first.start('https://example.test',{}).denied,true);
  assert.equal(first.start('file:///C:/example.txt').denied,true);
  assert.equal(first.start('ms-settings:test').denied,true);
  assert.equal(first.start('not a URL').denied,true);
  const active=first.start().item;
  const id=first.tracker.list()[0].id;
  for(let i=0;i<32;i++)first.start().item.emit('done',{},'cancelled');
  assert.equal(first.tracker.list().length,31);
  assert.equal(first.tracker.list().at(-1).id,id);
  assert.equal(active.listenerCount('updated'),1);
  assert.deepEqual(second.tracker.list(),[]);
});

test('reveal only accepts a completed id with a file still at the recorded save location',async t=>{
  const {tracker,start,shown}=isolated(t);
  const folder=await mkdtemp(path.join(os.tmpdir(),'mdy-download-unit-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=path.join(folder,'renamed.txt');
  await writeFile(file,'fixture');
  const {item}=start();item.saved=file;
  const id=tracker.list()[0].id;
  await assert.rejects(tracker.reveal(file),/没有可显示/);
  await assert.rejects(tracker.reveal(id),/没有可显示/);
  item.emit('done',{},'completed');
  await tracker.reveal(id);
  assert.deepEqual(shown,[file]);
  await rm(file);
  await assert.rejects(tracker.reveal(id),/找不到文件/);
  assert.deepEqual(shown,[file]);
});