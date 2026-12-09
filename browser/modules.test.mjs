import test from 'node:test';
import assert from 'node:assert/strict';
import {domains,domainRequest,readBatchRequest} from './modules/domains.mjs';
import {Executor} from '../extension/core.js';
import {McpGate,readOnly} from '../extension/mcp-policy.js';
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
test('read batch accepts validated reads only and returns individually verified or failed rows',async()=>{
 const command=readBatchRequest({tabId:16,items:[{op:'records.taskPage',params:{page:2,size:10}},{op:'records.projectTodos'},{op:'site.session'}]});
 assert.equal(command.tabId,16);assert.equal(readOnly(command),true);
 for(const items of [[{op:'plan.batch'}],[{op:'records.claimNumber'}],[{op:'script.execute'}],[{op:'records.taskPage',params:{page:0}}],[{op:'plan.get'}],Array.from({length:13},()=>({op:'site.session'}))])assert.throws(()=>readBatchRequest({items}));
 assert.throws(()=>readBatchRequest({items:[{op:'site.session'}],tabId:0}));
 const store=new Map(),reads=[];
 const executor=new Executor({get:key=>store.get(key),set:(key,value)=>store.set(key,value)},async({op},e)=>{
   assert.equal(e.tabId,16);reads.push(op);
   if(op==='records.projectTodos')throw Error('fixture failure');
   return {serverVerified:true,data:{op}};
 });
 const gate=new McpGate(e=>executor.run(e),()=>{throw Error('preview identity is not a read');});
 const result=await gate.handle({kind:'read',command});
 assert.equal(result.requestId,command.requestId);
 assert.equal(result.status,'partial_success');assert.deepEqual(result.steps.map(r=>[r.id,r.status]),[['read1','success'],['read2','failed'],['read3','success']]);
 assert.deepEqual(reads,['records.taskPage','records.projectTodos','site.session']);
});
const preview=(id,target)=>({previewJobId:id,command:{requestId:'req-'+id,steps:[{op:'records.linkNode',params:{taskId:target}}]}});
const item=(accountId,previewJobId)=>({accountId,previewJobId});
test('resume checks original dispatched receipt in original account and never replays; failed dependencies stay blocked',async()=>{
 const a=item('qa-a','first'),b=item('qa-a','independent'),c={...item('qa-b','dependent'),dependsOn:[a]},sent=[],reads=[];
 let receipt={id:'original',status:'dispatched',kind:'execute'};
 const run=items=>multi({items,approval:'fixture'},id=>id,{
   check:async(cfg,id)=>assert.equal(cfg,id),load:async(_cfg,id)=>preview(id,id),
   execute:async(cfg,p)=>{sent.push([cfg,p.previewJobId]);return p.previewJobId==='first'?{status:'dispatched',jobId:'original',requestId:'req-first'}:{status:'success'};},
   readReceipt:async(cfg,op,{jobId})=>{reads.push([cfg,op,jobId]);return receipt;}
 });
 const first=await run([a,b,c]);assert.deepEqual(first.results.map(r=>r.status),['dispatched','blocked','blocked']);
 const tail=first.continuation;assert.deepEqual(tail.map(r=>[r.previewJobId,r.afterReceipts[0].require]),[['independent','settled'],['dependent','applied']]);
 assert.deepEqual((await run(tail)).results.map(r=>r.status),['blocked','blocked']);
 receipt={...receipt,status:'completed',result:{requestId:'req-other',outcome:'not_executed'}};
 assert.deepEqual((await run(tail)).results.map(r=>r.status),['blocked','blocked']);
 receipt.result={requestId:'req-first',code:'PREVIEW_EXPIRED',outcome:'not_executed'};
 const resumed=await run(tail);assert.deepEqual(resumed.results.map(r=>r.status),['success','blocked']);
 assert.equal(resumed.results[1].blockKind,'dependency_failed');assert.deepEqual(resumed.continuation,[]);
 assert.deepEqual(sent,[['qa-a','first'],['qa-a','independent']]);assert.deepEqual(reads,Array(3).fill(['qa-a','xutu_result','original']));
});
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
 assert.equal(Object.hasOwn(result,'followup'),false);
 assert.deepEqual(result.unprocessed,[]);
});
test('different plan IDs and explicit versions do not bypass the same-account queue', {timeout:4000}, async()=>{
 const items=[item('a','first'),item('a','next'),item('b','other')];
 const first=deferred(),otherFinished=deferred(),started=[],finished=[];
 const work=multi({items,approval:'本次确认'},id=>id,{
  load:async(_cfg,id)=>({previewJobId:id,command:{requestId:'req-'+id,
   steps:[{op:'plan.update',target:{id:'plan-'+id,version:1}}]}}),
  execute:async(accountId,p,{executionId})=>{
   started.push([accountId,p.previewJobId]);
   if(p.previewJobId==='first')await first.promise;
   finished.push(p.previewJobId);
   if(p.previewJobId==='other')otherFinished.resolve();
   return {status:'success',jobId:executionId,requestId:p.command.requestId,
    result:{steps:[{targetId:p.command.steps[0].target.id,serverVerified:true}]}};
  }
 });
 try{
  await otherFinished.promise;
  assert.deepEqual(started,[['a','first'],['b','other']]);
  assert.deepEqual(finished,['other']);
 }finally{first.resolve();}
 const report=await work;
 assert.deepEqual(started,[['a','first'],['b','other'],['a','next']]);
 assert.deepEqual(finished,['other','first','next']);
 assert.deepEqual(report.groups.saved.map(({accountId,previewJobId,requestId,targetId})=>[accountId,previewJobId,requestId,targetId]),
  items.map(({accountId,previewJobId:id})=>[accountId,id,'req-'+id,'plan-'+id]));
 const jobIds=report.results.map(r=>r.jobId);
 assert.equal(new Set(jobIds).size,items.length);assert.ok(jobIds.every(Boolean));
 assert.deepEqual(report.groups.saved.map(r=>r.jobId),jobIds);
});
test('pending/unknown block only dependency or account uncertainty; deterministic failure and disconnected sibling do not stop work',async()=>{
 const items=[item('a','one'),item('b','same'),item('a','independent'),item('a','slow'),item('a','locked'),item('c','success'),item('x','offline')];
 const result=await multi({items,approval:'本次确认'},id=>{if(id==='x')throw Object.assign(Error('offline'),{code:'ENOENT'});return id;},{
  load:async(_cfg,id)=>preview(id,id==='same'?'one':id),
  execute:async(_cfg,p)=>({status:{one:'pending',independent:'not_executed',slow:'dispatched',success:'success'}[p.previewJobId],
    ...(p.previewJobId==='one'?{jobId:'original-job',result:{steps:[{data:{requestId:'application',reviewer:'Fixture reviewer'}}]}}:{})})
 });
 assert.deepEqual(result.results.map(r=>r.status),['pending','blocked','not_executed','dispatched','blocked','success','interrupted']);
 assert.deepEqual(result.unprocessed,[items[1],items[4]]);
 assert.deepEqual(result.groups.pending.map(r=>[r.jobId,r.requestId,r.applicationId,r.targetId]),[['original-job','req-one','application','one']]);
 assert.equal(result.groups.pending[0].reviewer,'Fixture reviewer');assert.match(result.groups.pending[0].next,/勿重提/);
 assert.deepEqual(result.groups.uncertain.map(r=>r.previewJobId),['slow']);
});
test('connection change blocks before dispatch; an exception after dispatch retains original IDs and stops same-account writes',async()=>{
 const items=[item('a','first'),item('a','second')],load=async(_cfg,id)=>preview(id,id),seen=[];
 const changed=await multi({items,approval:'1'},()=>({url:'window-'+seen.length}),{load,check:async()=>seen.push('checked'),execute:async()=>{throw Error('should not execute');}});
 assert.deepEqual(changed.results.map(r=>r.status),['not_started','not_started']);
 let executionId;
 const unknown=await multi({items,approval:'1'},id=>id,{load,execute:async(_cfg,p,options)=>{executionId=options.executionId;throw Error('uncertain');}});
 assert.deepEqual(unknown.results.map(r=>r.status),['unconfirmed','blocked']);
 assert.equal(unknown.groups.uncertain[0].jobId,executionId);assert.equal(unknown.groups.uncertain[0].requestId,'req-first');
});
test('explicit cross-object dependencies wait for original results and never treat a pending application as effective',async()=>{
 const a=item('a','a'),b=item('b','b'),c=item('c','c'),d=item('b','d');
 const items=[a,{...b,dependsOn:[a]},c,{...d,dependsOn:[b]}],first=deferred(),independent=deferred(),writes=[];
 const options={load:async(_cfg,id)=>preview(id,id),execute:async(_cfg,p)=>{
   writes.push(p.previewJobId);
   if(p.previewJobId==='a'){await first.promise;return {status:'pending'};}
   if(p.previewJobId==='c')independent.resolve();
   return {status:'success'};
 }};
 await assert.rejects(multi({items:[{...a,dependsOn:[b]},b],approval:'1'},id=>id,options),/依赖/);assert.deepEqual(writes,[]);
 for(const invalid of [[a,{...b,dependsOn:[a,a]}],[a,{...b,dependsOn:[item('c','stale-from-other-batch')]}],[{...a,dependsOn:[a]}]])
   await assert.rejects(multi({items:invalid,approval:'1'},id=>id,options),/依赖/);
 assert.deepEqual(writes,[]);
 const running=multi({items,approval:'1'},id=>id,options);
 await independent.promise;assert.deepEqual(writes,['a','c']);first.resolve();
 const report=await running;
 assert.deepEqual(report.results.map(row=>row.status),['pending','blocked','success','blocked']);
 assert.deepEqual(report.results[1].blockedBy,a);assert.deepEqual(report.results[3].blockedBy,b);
 assert.deepEqual(writes,['a','c']);
 const unknownWrites=[];
 const uncertain=await multi({items,approval:'1'},id=>id,{...options,execute:async(_cfg,p)=>{
   unknownWrites.push(p.previewJobId);return {status:p.previewJobId==='a'?'receipt_unavailable':'success'};
 }});
 assert.deepEqual(uncertain.results.map(row=>row.status),['receipt_unavailable','blocked','success','blocked']);
 assert.deepEqual(unknownWrites,['a','c']);
 for(const status of ['success','no_change']){
   const confirmed=[];const out=await multi({items:items.slice(0,2),approval:'1'},id=>id,{...options,execute:async(_cfg,p)=>{
     confirmed.push(p.previewJobId);return {status};
   }});
   assert.deepEqual(confirmed,['a','b']);assert.deepEqual(out.results.map(row=>row.status),[status,status]);
 }
});
test('a later batch still reserves the same task and account until the original job has a final receipt',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'mdy-write-ledger-test-'));
 try{
  const first=reservations(dir),writes=[];
  const a=item('a','first'),b=item('b','second'),c=item('b','third'),d=item('a','fourth'),same='opaque-task';
  const load=async(_cfg,id)=>preview(id,['first','second'].includes(id)?same:id);
  const execute=async(_cfg,p,options)=>{writes.push(p.previewJobId);return {status:p.previewJobId==='first'?'dispatched':'success',jobId:options.executionId};};
  const run=(items,ledger)=>multi({items,approval:'1'},id=>id,{load,execute,ledger});
  const job=(await run([a],first)).results[0];assert.equal(job.status,'dispatched');
  assert.doesNotMatch(readFileSync(join(dir,'reservations.json'),'utf8'),/opaque-task/);
  const next=reservations(dir);
  const final={id:job.jobId,kind:'execute',status:'completed',result:{status:'success',steps:[{status:'success',serverVerified:true}]}};
  next.settle('b',final); // A different account never removes the row.
  next.settle('a',{...final,id:'different-job'});
  next.settle('a',{...final,result:{status:'failed',outcome:'unconfirmed'}});
  const follow=await run([b,c,d],next);
  assert.deepEqual(follow.results.map(r=>r.status),['blocked','success','blocked']);
  assert.deepEqual(follow.results[2].blockedBy,{jobId:job.jobId,requestId:'req-first'});
  assert.deepEqual(writes,['first','third']);
  assert.ok(next.find('a',job.jobId));
  next.settle('a',final);next.settle('a',final);
  assert.deepEqual((await run([b,d],next)).results.map(r=>r.status),['success','success']);
  assert.deepEqual(writes,['first','third','second','fourth']);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a new batch checks the exact old job once and releases only a verified final receipt',async()=>{
 for(const state of ['late_success','not_dispatched','queued','unknown','wrong_job','wrong_request','missing']){
  const dir=mkdtempSync(join(tmpdir(),'mdy-late-receipt-'));
  try{
   const ledger=reservations(dir),reads=[],writes=[];
   const old={id:'old-job',kind:'execute',status:'completed',result:{requestId:'old-request',status:'success',steps:[{status:'success',serverVerified:true}]}};
   if(state==='not_dispatched')old.result={outcome:'not_executed'};
   if(state==='queued')old.status='queued';
   if(state==='unknown')old.result={requestId:'old-request',outcome:'unconfirmed'};
   if(state==='wrong_job')old.id='different-job';
   if(state==='wrong_request')old.result.requestId='different-request';
   ledger.reserve({accountId:'a',jobId:'old-job',requestId:'old-request',keys:['project:first']});
   const reports=await multi({items:[item('a','second'),item('a','third')],approval:'1'},id=>id,{
    ledger,load:async(_cfg,id)=>preview(id,id),
    readReceipt:async(cfg,op,args)=>{reads.push([cfg,op,args]);if(state==='missing')throw Error('unavailable');return old;},
    execute:async(_cfg,p)=>{writes.push(p.previewJobId);return {status:'success'};}
   });
   const settled=['late_success','not_dispatched'].includes(state);
   assert.deepEqual(reads,[['a','xutu_result',{jobId:'old-job'}]],state);
   assert.deepEqual(writes,settled?['second','third']:[],state);
   assert.deepEqual(reports.results.map(row=>row.status),settled?['success','success']:['blocked','blocked'],state);
   assert.equal(Boolean(ledger.find('a','old-job')),!settled,state);
  }finally{rmSync(dir,{recursive:true,force:true});}
 }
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
