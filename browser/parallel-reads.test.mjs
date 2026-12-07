import test from 'node:test';
import assert from 'node:assert/strict';
import {parallelReads} from './modules/parallel-reads.mjs';

const a='000000000001',b='000000000002',c='000000000003';
test('two accounts and both transports overlap with a three-item limit and stable ordering',async()=>{
  let active=0,peak=0;
  const pending=[],calls=[];
  const flow=parallelReads({items:[{accountId:a,transport:'api',resource:'tasks'},{accountId:b,transport:'mcp',op:'system.version'},
    {accountId:b,transport:'api',resource:'projects'},{accountId:a,transport:'mcp',op:'system.health'}]}, {
    resolve:id=>id,check:async()=>{},observe:async(_cfg,id)=>({status:'completed',result:{id}}),
    async call(cfg,tool){
      calls.push([cfg,tool]);peak=Math.max(peak,++active);
      await new Promise(resolve=>pending.push(resolve));active--;
      return tool==='xutu_read'?{jobId:'receipt-'+cfg}:{outcome:'read',items:[{id:cfg}]};
    }
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,3);assert.deepEqual(calls.slice(0,3).map(call=>call[1]).sort(),['xutu_official_business','xutu_official_business','xutu_read']);
  pending.splice(0).forEach(release=>release());await new Promise(resolve=>setImmediate(resolve));pending.splice(0).forEach(release=>release());
  const {results}=await flow;
  assert.equal(peak,3);assert.deepEqual(results.map(r=>[r.accountId,r.transport,r.outcome]),[[a,'api','read'],[b,'mcp','completed'],[b,'api','read'],[a,'mcp','completed']]);
});

test('out-of-scope accounts and stale browser identity never return data or fall back',async()=>{
  let checks=0;const calls=[];
  const io={resolve:id=>{if(id===c)throw Error();return id;},check:async()=>{if(++checks>1)throw Error();},
    observe:async()=>({status:'completed',result:{internal:'must not be returned'}}),
    call:async(cfg,tool)=>{calls.push([cfg,tool]);return tool==='xutu_read'?{jobId:'old'}:{outcome:'api_denied'};}};
  const {results}=await parallelReads({items:[{accountId:a,transport:'mcp',op:'system.health'},{accountId:b,transport:'api',resource:'tasks'},
    {accountId:c,transport:'api',resource:'tasks'}]},io);
  assert.deepEqual(results.map(r=>r.outcome),['unavailable','api_denied','unavailable']);
  assert.equal(results[0].result,undefined);assert.equal(calls.length,2);
  await assert.rejects(parallelReads({items:[{accountId:a,transport:'mcp',op:'plan.delete'}]},io),/拒|写/);assert.equal(calls.length,2);
});