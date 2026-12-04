import test from 'node:test';
import assert from 'node:assert/strict';
import {domains,domainRequest} from './modules/domains.mjs';
import {multi} from './modules/multi.mjs';
import {address,highlights} from './desktop/navigation.mjs';
import {choose} from './updates.mjs';
import {settings} from './common.mjs';
import {reservations} from './modules/write-reservations.mjs';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('address bar supports ordinary sites, prevents privileged navigation, and summarizes three release notes',()=>{
 assert.equal(address('example.org/path'),'https://example.org/path');assert.equal(address('http://localhost:5234'),'http://localhost:5234/');
 for(const url of ['javascript:alert(1)','file:///C:/','https://user:pass@example.com'])assert.throws(()=>address(url));
 assert.deepEqual(highlights('# 新版\n- 甲\n- 乙\n- 丙\n- 丁'),['甲','乙','丙']);
});
test('component asset matching both runtimes wins over the full package',()=>{
 const version='2.0.0',tag='browser-v'+version;
 const names=['MDY-Plan-Browser-'+version+'-win-x64.exe','MDY-Components-'+version+'-electron-'+settings.electronVersion+'-node-'+settings.nodeSha256.slice(0,12)+'-win-x64.exe'];
 const assets=names.map(name=>({name,size:2,digest:'sha256:'+'a'.repeat(64),browser_download_url:'https://github.com/'+settings.repository+'/releases/download/'+tag+'/'+name}));
 assert.equal(choose([{tag_name:tag,assets}],'1.0.0').name,names[1]);
});
test('domain tools use the underlying read or preview policy and expose param schemas',()=>{
 const plan=domains.find(t=>t.name==='mdy_plan');assert.equal(domainRequest(plan,{op:'plan.list'}).wire,'xutu_read');
 assert.equal(domainRequest(plan,{op:'plan.update'}).wire,'xutu_preview');
 assert.ok(domainRequest(plan,{op:'plan.create',schema:true}).schema);assert.throws(()=>domainRequest(plan,{op:'node.create'}));
});
const preview=(id,target)=>({previewJobId:id,command:{requestId:'req-'+id,steps:[{op:'records.linkNode',params:{taskId:target}}]}});
const item=(accountId,previewJobId)=>({accountId,previewJobId});
const deferred=()=>{let resolve;return {promise:new Promise(ok=>{resolve=ok;}),resolve};};
test('multi-account resolves scope before writing, overlaps independent accounts, and serializes same target across accounts',async()=>{
 const accepted=new Set(['a','b','c']);const resolve=id=>{if(!accepted.has(id))throw Error('scope');return id;};
 const calls=[],first=deferred(),started=deferred();
 const load=async(_cfg,id)=>preview(id,['one','two'].includes(id)?'same':id);
 const execute=async(id,p)=>{calls.push([id,p.previewJobId]);if(p.previewJobId==='one')await first.promise;if(p.previewJobId==='three')started.resolve();return {status:'success'};};
 const options={load,execute};
 const items=[item('a','one'),item('b','two'),item('c','three')];
 await assert.rejects(multi({items:[items[0],item('x','two')],approval:'本次确认'},resolve,options),/scope/);assert.deepEqual(calls,[]);
 const work=multi({items,approval:'本次确认'},resolve,options);
 await started.promise;assert.deepEqual(calls,[['a','one'],['c','three']]);
 first.resolve();const result=await work;
 assert.deepEqual(calls,[['a','one'],['c','three'],['b','two']]);
 assert.deepEqual(result.results.map(r=>r.previewJobId),['one','two','three']);
 assert.deepEqual(result.unprocessed,[]);
});
test('pending/unknown block only dependency or account uncertainty; deterministic failure and disconnected sibling do not stop work',async()=>{
 const items=[item('a','one'),item('b','same'),item('a','independent'),item('a','slow'),item('a','locked'),item('c','success'),item('x','offline')];
 const result=await multi({items,approval:'本次确认'},id=>{if(id==='x')throw Object.assign(Error('offline'),{code:'ENOENT'});return id;},{
  load:async(_cfg,id)=>preview(id,id==='same'?'one':id),
  execute:async(_cfg,p)=>({status:{one:'pending',independent:'not_executed',slow:'dispatched',success:'success'}[p.previewJobId]})
 });
 assert.deepEqual(result.results.map(r=>r.status),['pending','blocked','not_executed','dispatched','blocked','success','interrupted']);
 assert.deepEqual(result.unprocessed,[items[1],items[4]]);
});
test('later batch in another process keeps the same task reserved until its owner gets a final receipt',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'mdy-write-ledger-test-'));
 try{
  const first=reservations(dir),writes=[];
  const a=item('a','first'),b=item('b','second'),c=item('b','third'),same='opaque-task';
  const load=async(_cfg,id)=>preview(id,id==='third'?'independent':same);
  const execute=async(_cfg,p,options)=>{writes.push(p.previewJobId);return {status:p.previewJobId==='first'?'dispatched':'success',jobId:options.executionId};};
  const run=(items,ledger)=>multi({items,approval:'1'},id=>id,{load,execute,ledger});
  const job=(await run([a],first)).results[0];assert.equal(job.status,'dispatched');
  assert.doesNotMatch(readFileSync(join(dir,'reservations.json'),'utf8'),/opaque-task/);
  const next=reservations(dir);
  const final={id:job.jobId,kind:'execute',status:'completed',result:{status:'success',steps:[{status:'success',serverVerified:true}]}};
  next.settle('b',final); // A different account never removes the row.
  next.settle('a',{...final,result:{status:'failed',outcome:'unconfirmed'}});
  const follow=await run([b,c],next);
  assert.deepEqual(follow.results.map(r=>r.status),['blocked','success']);
  assert.deepEqual(writes,['first','third']);
  assert.ok(next.find('a',job.jobId));
  next.settle('a',final);next.settle('a',final);
  assert.equal((await run([b],next)).results[0].status,'success');
  assert.deepEqual(writes,['first','third','second']);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('single installer release keeps the small automatic update scoped to the official source tag',()=>{
  const version='0.9.3',tag='browser-v'+version,full='MDY-Plan-Browser-'+version+'-win-x64.exe';
  const small='MDY-Components-'+version+'-electron-'+settings.electronVersion+'-node-'+settings.nodeSha256.slice(0,12)+'-win-x64.exe';
  const asset={name:full,browser_download_url:'https://github.com/'+settings.repository+'/releases/download/'+tag+'/'+full,size:702,digest:'sha256:'+'b'.repeat(64)};
  const release={tag_name:tag,assets:[asset],body:'更新说明\n<!-- mdy-update '+small+' '+'a'.repeat(64)+' 199 -->'};
  const chosen=choose([release],'0.9.2');
  assert.equal(chosen.url,'https://raw.githubusercontent.com/'+settings.repository+'/'+tag+'/browser/distribution/windows-update.exe');
  assert.equal(chosen.notes,'更新说明');assert.equal(chosen.size,199);
  assert.equal(choose([{...release,body:release.body.replace(small,'unknown')}],'0.9.2').name,full);
});
