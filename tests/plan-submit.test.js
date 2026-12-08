import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiAdapter} from '../extension/api.js';
import {executePreview,writeStatus} from '../browser/bridge.mjs';
import {domainRequest,domains} from '../browser/modules/domains.mjs';
import {envelope,site} from './v25-helpers.js';

function fixture(){
 const source=site();source.add('P');const record=source.records.get('P');
 Object.assign(record,{revision:3,review:{status:'modified'}});record.current.start='2026-12-01';
 const calls=[];let result='approved',actor='USER_A',editable=false;
 const api=new ApiAdapter(async(path,method='GET',body)=>{
  if(path==='/api/session')return {actor,role:'user'};
  if(path==='/api/plans')return [{id:'P',assistantEditable:editable}];
  if(path==='/api/plans/P'&&method==='GET')return structuredClone(record);
  assert.equal(path,'/api/plans/P/submit');assert.equal(method,'POST');calls.push(body);
  record.revision++;record.review.status=result;return {revision:record.revision};
 });
 const step={id:'submit',op:'review.submit',target:{id:'P',version:3}};
 return {record,calls,step,run:mode=>api.run(step,envelope([step],{mode})),set result(v){result=v;},set actor(v){actor=v;},set editable(v){editable=v;}};
}

test('native submit is discoverable, previews without POST and uses exactly the native payload once',async()=>{
 const f=fixture();
 assert.equal(domainRequest(domains.find(t=>t.name==='mdy_review'),{op:'review.submit'}).wire,'xutu_preview');
 const result=await f.run('preview');assert.match(result.data.notice,/提交并自动审核/);assert.equal(f.calls.length,0);
 const preview={previewJobId:'preview',command:{steps:[f.step]},result:{status:'success',steps:[result]}};
 const skipped=await executePreview(null,preview,{approval:'1',invoke:()=>assert.fail('unexpected dispatch')});
 assert.match(skipped.reason,/allowReview:true/);
 const saved=await executePreview(null,preview,{allowReview:true,approval:'1',invoke:async(_cfg,name,args)=>{
  if(name==='xutu_execute'){assert.equal(args.previewJobId,'preview');return {jobId:'original'};}
  const result=await f.run('execute');return {status:'completed',result:{status:'success',steps:[{...result,status:'success'}]}};
 }});
 assert.equal(saved.status,'success');assert.equal(saved.result.steps[0].websiteState.reviewStatus,'approved');
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].baseRevision,3);
 assert.deepEqual(Object.keys(f.calls[0]).sort(),['baseRevision','operation']);
});

test('native submit preserves website pending and rejects unconfirmed statuses',async()=>{
 const f=fixture();f.result='submitted';const step=await f.run('execute');
 assert.equal(writeStatus({status:'success',steps:[{...step,status:'success'}]}),'pending');
 const other=fixture();other.result='modified';await assert.rejects(other.run('execute'),{code:'SERVER_NOT_CONFIRMED'});
 assert.equal(other.calls.length,1);
});

test('missing start, empty graph, stale version, pending state and denied editor send zero writes',async()=>{
 for(const alter of [f=>f.record.current.start='',f=>f.record.current.edges=[],f=>f.record.revision++,f=>f.record.review.status='submitted',f=>f.actor='Outsider']){
  const f=fixture();alter(f);await assert.rejects(f.run('execute'));assert.equal(f.calls.length,0);
 }
 const f=fixture();f.actor='Assistant';f.editable=true;
 assert.equal((await f.run('preview')).serverVerified,false);assert.equal(f.calls.length,0);
});