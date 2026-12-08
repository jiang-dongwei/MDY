import test from 'node:test';
import assert from 'node:assert/strict';
import {executePreview} from './bridge.mjs';

test('original confirmed previews can execute with an explicit outcome policy; defaults remain direct-only',async()=>{
 const calls=[];
 const invoke=async(_cfg,op,args)=>{
  if(op==='xutu_execute'){calls.push(args);return {jobId:args.jobId};}
  assert.equal(op,'xutu_result');
  return {status:'completed',result:{status:'success',steps:[{status:'success',serverVerified:true}]}};
 };
 const run=(op,options={},permission)=>executePreview({}, {previewJobId:'confirmed-fixture',command:{requestId:'fixture-request',steps:[{op}]},result:{status:'success',steps:[{data:{permission}}]}},{approval:'1',invoke,...options});
 for(const op of ['plan.create','node.update','history.resolvePending']){
  assert.equal((await run(op)).status,'skipped');
  assert.equal((await run(op,{allowUnclassified:true})).status,'success');
 }
 assert.equal((await run('review.submit',{allowUnclassified:true})).status,'skipped');
 assert.equal((await run('records.submit',{allowUnclassified:true})).status,'skipped');
 assert.equal((await run('records.linkNode',{allowUnclassified:true},{decision:'review'})).status,'skipped');
 assert.equal((await run('review.submit',{allowReview:true})).status,'success');
 assert.equal((await run('edge.update',{allowReview:true,allowUnclassified:true},{decision:'denied'})).status,'skipped');
 assert.equal(calls.length,4);
 assert.ok(calls.every(c=>c.previewJobId==='confirmed-fixture'&&c.approval==='1'));
});