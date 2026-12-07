import test from 'node:test';
import assert from 'node:assert/strict';
import {businessAPI} from './modules/api-business.mjs';

function fixture(){
  const counts={snapshots:0,writes:0},rows=new Map();
  const before=(id='t1')=>rows.get(id)||{id,status:'等待',targetDate:'',revision:'1',writeMode:'direct'};
  const transport={conditionalTaskWrites:true,
    verify:async accountId=>({accountId,expectedSubject:accountId,bearerSubject:accountId,credentialId:'fixture-'+accountId}),
    taskSnapshot:async({taskId})=>{counts.snapshots++;return before(taskId);},
    updateTask:async({id,changes,expectedRevision,requestId,path})=>{
      counts.writes++;assert.equal(path,'/tasks/update');assert.equal(expectedRevision,before(id).revision);
      const after={...before(id),...changes,revision:'2'};rows.set(id,after);
      return {outcome:'saved',requestId,taskId:id,after};
    }
  };
  return {counts,transport,rows,before,api:businessAPI({transport})};
}

test('production without a verified transport stays closed',async()=>{
  const api=businessAPI();for(const method of ['list','listBatch','preview','execute','executeBatch']){
    assert.deepEqual(await api[method](),{outcome:'disabled_until_official_contract'});
  }
});

test('allowlisted independent reads are limited to three in flight; no credential or unrelated fields returned',async()=>{
  let active=0,peak=0;const paths=[];
  const {transport,api}=fixture();
  transport.read=async({path,query,credential})=>{
    assert.equal(query.get('size'),'2');assert.equal(credential,'fixture-alice');
    paths.push(path);peak=Math.max(peak,++active);await new Promise(resolve=>setImmediate(resolve));active--;
    return {items:[{id:'one',title:'fixture',token:'never returned'}]};
  };
  const resources=['projects','tasks','todos','work','plans'];
  const result=await api.listBatch('alice',resources.map(resource=>({resource,params:{size:2}})));
  assert.equal(peak,3);assert.deepEqual(paths,['/projects','/tasks','/project-todos','/work-tasks','/plans']);
  assert.deepEqual(result.results.map(r=>r.items[0]),resources.map(()=>({id:'one',title:'fixture'})));
  await assert.rejects(api.list('alice','https://example.invalid'),/invalid_query/);
  transport.verify=async()=>({accountId:'alice',expectedSubject:'alice',bearerSubject:'bob',credentialId:'fixture'});
  await assert.rejects(api.list('alice','tasks'),/identity_unverified/);assert.equal(paths.length,5);
});

test('one approval for status and date tasks; exact receipt skips post-write reads',async()=>{
  const {api,counts}=fixture();
  const a=await api.preview('alice','t1',{status:'进行中'}),b=await api.preview('alice','t2',{targetDate:'2030-02-01'});
  assert.equal(counts.snapshots,2);assert.equal(counts.writes,0);
  assert.equal((await api.executeBatch('bob',[a.id,b.id],'1')).outcome,'not_confirmed');
  assert.equal((await api.executeBatch('alice',[a.id,b.id],'no')).outcome,'not_confirmed');
  const result=await api.executeBatch('alice',[a.id,b.id],'1');
  assert.equal(result.groups.saved.length,2);assert.equal(result.groups.saved[1].after.targetDate,'2030-02-01');
  assert.deepEqual(counts,{snapshots:4,writes:2});
  assert.equal((await api.execute('alice',a.id,'1')).outcome,'not_confirmed');
});

test('definitive approval receipt is not claimed effective; incomplete receipt checks target once and blocks retries',async()=>{
  const {api,transport,counts}=fixture();
  transport.updateTask=async({id,requestId})=>{counts.writes++;return {outcome:'pending',taskId:id,requestId,applicationId:'apply1'};};
  const a=await api.preview('alice','t1',{status:'进行中'});
  assert.equal((await api.execute('alice',a.id,'1')).outcome,'pending');assert.equal(counts.snapshots,2);
  transport.updateTask=async()=>{counts.writes++;return {outcome:'saved'};};
  const b=await api.preview('alice','t2',{status:'进行中'}),repeat=await api.preview('bob','t2',{status:'待验收'});
  assert.equal((await api.execute('alice',b.id,'1')).outcome,'unknown');assert.equal(counts.snapshots,6);
  assert.equal((await api.execute('bob',repeat.id,'1')).outcome,'blocked');
  assert.deepEqual(counts,{snapshots:6,writes:2});
});

test('changed revision stops before dispatch; 403-style definitive denial is never retried',async()=>{
  const {api,transport,counts,rows,before}=fixture();
  const a=await api.preview('alice','t1',{status:'进行中'});rows.set('t1',{...before(),revision:'newer'});
  assert.equal((await api.execute('alice',a.id,'1')).outcome,'stale_preview');assert.equal(counts.writes,0);
  const b=await api.preview('alice','t1',{status:'进行中'});
  transport.updateTask=async()=>{counts.writes++;return {outcome:'denied'};};
  assert.equal((await api.execute('alice',b.id,'1')).outcome,'denied');assert.deepEqual(counts,{snapshots:4,writes:1});
});