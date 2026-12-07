import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {catalogURL,catalogPeriod,createCatalog} from './modules/api-catalog.mjs';

const doc=(version,paths)=>({openapi:'3.1.0',info:{version,description:'untrusted prose'},paths,
  servers:[{url:'https://not-official.invalid/'}],components:{secret:'not in projection'}});
const first=doc('1.0.0',{'/tasks':{get:{summary:'untrusted prose'},post:{}}});
const newer=doc('1.1.0',{'/tasks':{get:{deprecated:true}},'/new':{get:{}}});
function fixture(){let time=Date.now()-86400_000;return {now:()=>time,advance:ms=>{time+=ms;}};}

test('single refresh serves concurrent filtered requests; TTL finds new, removed and deprecated operations',async()=>{
  const clock=fixture();let release,reply=first;
  const requests=[];
  const catalog=createCatalog({...clock,request:(url,options)=>{requests.push({url,options});return new Promise(resolve=>{release=()=>resolve(Response.json(reply));});}});
  const warmed=catalog.refresh(),a=catalog.lookup({method:'GET'}),b=catalog.lookup({method:'POST',refresh:true});
  assert.equal(requests.length,1);release();await warmed;
  assert.deepEqual((await a).operations.map(op=>op.path),['/tasks']);
  assert.equal((await b).operations[0].method,'POST');
  const [{url,options}]=requests;
  assert.equal(url,catalogURL);
  assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
  assert.equal(options.cache,'no-store');assert.deepEqual(options.headers,{Accept:'application/json'});assert.ok(options.signal instanceof AbortSignal);
  assert.equal((await catalog.lookup({refresh:true})).documentVersion,'1.0.0'); // bounded manual refresh
  assert.equal(requests.length,1);
  reply=newer;clock.advance(catalogPeriod);
  const change=catalog.lookup({limit:1});assert.equal(requests.length,2);release();
  const updated=await change;
  assert.equal(updated.documentVersion,'1.1.0');assert.equal(updated.nextOffset,1);
  assert.equal(updated.operations[0].path,'/new');assert.equal(updated.operations[0].availability,'discovered_only');
  assert.equal((await catalog.lookup({offset:1})).operations[0].deprecated,true);
  assert.equal((await catalog.lookup({method:'POST'})).total,0);
  assert.equal((await catalog.lookup({query:'NEW'})).total,1);
  assert.equal((await catalog.lookup({path:'/tasks'})).authenticatedReads,'separate_user_assignment_required');
});

test('conditionally validates ETag; survives restart offline and retains valid timestamps on malformed refresh',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-catalog-fixture-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const clock=fixture(),file=path.join(dir,'catalog.json');
  const seen=[];let reply=()=>Response.json(first,{headers:{etag:'W/"first"'}});
  const request=(_url,opts)=>{seen.push(opts.headers);return reply();};
  const catalog=createCatalog({...clock,file,request});
  const original=await catalog.lookup();
  clock.advance(30_000);reply=()=>new Response(null,{status:304});
  const confirmed=await catalog.lookup({refresh:true});
  assert.equal(seen[1]['If-None-Match'],'W/"first"');
  assert.equal(confirmed.status,'current');assert.equal(confirmed.documentFetchedAt,original.documentFetchedAt);
  assert.notEqual(confirmed.lastCheckedAt,original.lastCheckedAt);
  clock.advance(1000);reply=()=>{throw Error('private fixture error');};
  const restarted=createCatalog({...clock,file,request});
  const stale=await restarted.lookup();
  assert.equal(stale.status,'stale');assert.equal(stale.refreshError,'unreachable');assert.equal(stale.lastCheckedAt,confirmed.lastCheckedAt);
  assert.equal(stale.documentVersion,'1.0.0');assert.notEqual(stale.lastAttemptAt,stale.lastCheckedAt);
  assert.ok(!JSON.stringify(stale).includes('private fixture error'));
  clock.advance(30_000);reply=()=>Response.json(doc('2.0.0',{}));
  assert.equal((await restarted.lookup()).refreshError,'invalid_document');
  assert.equal((await restarted.lookup()).documentVersion,'1.0.0');
  clock.advance(30_000);reply=()=>Response.json(newer);
  assert.equal((await restarted.lookup()).status,'current');
});

test('bounded JSON projection drops prose, refs and arbitrary targets',async()=>{
  const spec=doc('1.2.0',{
    '/tasks/{id}':{parameters:[{in:'path',name:'id',schema:{type:'string'},description:'untrusted prose'}],get:{parameters:[{
      $ref:'https://not-official.invalid/'},{in:'query',name:'q',schema:{type:'string',default:'untrusted prose'}},{in:'query',name:'bad name'}],
      operationId:'untrusted prose',description:'untrusted prose'}},
    '/ref':{$ref:'https://not-official.invalid/'},'/bounce':{get:{$ref:'https://not-official.invalid/'}},
    '//not-official.invalid/r':{get:{}},'/../target':{get:{}}
  });
  let requests=0;const catalog=createCatalog({request:()=>{requests++;return Response.json(spec);}});
  for(const bad of [{url:'https://not-official.invalid/'},{path:'/../target'},{method:'CONNECT'},{limit:100},{accountId:'fake'}]){
    await assert.rejects(catalog.lookup(bad),/目录查询参数无效/);
  }
  assert.equal(requests,0);
  const result=await catalog.lookup({path:'/tasks/{id}'});
  assert.equal((await catalog.lookup()).total,1);
  assert.deepEqual(result.operations,[{method:'GET',path:'/tasks/{id}',deprecated:false,availability:'discovered_only',parameters:[
    {name:'id',in:'path',required:true,type:'string'},{name:'q',in:'query',required:false,type:'string'}]}]);
  assert.doesNotMatch(JSON.stringify(result),/untrusted prose|not-official/);
  for(const [response,error] of [
    [()=>Response.redirect('https://not-official.invalid/'),'http_or_format'],
    [()=>new Response('<html>no</html>',{headers:{'content-type':'text/html'}}),'http_or_format'],
    [()=>new Response(' '.repeat(1024*1024+1),{headers:{'content-type':'application/json'}}),'invalid_document']
  ]){
    const unavailable=await createCatalog({request:response}).lookup();
    assert.equal(unavailable.status,'unavailable');assert.equal(unavailable.refreshError,error);assert.equal(unavailable.documentVersion,null);
  }
});

test('workspace stdio advertises one catalog tool; automatic refresh starts only after catalog use',()=>{
  const service=new URL('./modules/service.mjs',import.meta.url).href;
  const lines=[['tools/list'],['tools/call',{name:'mdy_workflow',arguments:{topic:'api'}}],
    ['tools/call',{name:'mdy_api_catalog',arguments:{method:'GET'}}]].map(([method,params],id)=>JSON.stringify({id,method,params}));
  const run=spawnSync(process.execPath,['--input-type=module','-e',`import {serve} from ${JSON.stringify(service)};
    let attempts=0,tick,period;globalThis.setInterval=(fn,ms)=>{tick=fn;period=ms;return {unref(){}};};
    await serve('workspace',{catalog:{async refresh(){attempts++;},async lookup(args){const before=attempts;tick();return {args,before,attempts,period};}}});`],
    {input:lines.join('\n')+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
  assert.equal(run.status,0,run.stderr);
  const [list,workflow,call]=run.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line).result);
  const names=list.tools.map(t=>t.name);
  assert.equal(names.filter(n=>n==='mdy_api_catalog').length,1);
  for(const name of ['mdy_accounts','mdy_read_batch','mdy_batch','mdy_workflow'])assert.ok(names.includes(name));
  assert.match(workflow.content[0].text,/discovered_only/);
  assert.deepEqual(JSON.parse(call.content[0].text),{args:{method:'GET'},before:0,attempts:1,period:catalogPeriod});
});