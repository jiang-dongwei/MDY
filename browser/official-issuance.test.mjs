import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {officialIssuance} from './desktop/official-issuance.mjs';
import {officialAPI} from './desktop/official-api.mjs';
import {createRelay} from '../mcp/relay.mjs';
import {call} from './common.mjs';

const mockToken='fake-generation-fixture',url='https://plan.fpgabbs.cn/api/access/tokens';
const signal=()=>new AbortController().signal;
const prepare={action:'prepare',purpose:'项目看板'};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-issuance-fixture-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const vault=new Map(),probes=[];
  let fail=false;
  const credential=officialAPI({owner:a=>a.saved,
    protect:text=>{if(fail===true||(fail==='token'&&text.includes(mockToken)))throw Error(mockToken);const box='ciphertext-'+vault.size;vault.set(box,text);return box;},
    unprotect:box=>vault.get(box),request:(_url,options)=>{probes.push(options.headers.Authorization);return Response.json({});}});
  function model(id){
    const account={id,dir:path.join(dir,id),saved:id};
    const cfg={site:id,allow:true,confirm:true,time:Date.now(),get:()=>Response.json({items:[{name:mockToken,id:mockToken,expires:'2030-01-02T00:00:00Z'}]}),
      post:()=>Response.json({token:mockToken}),requests:[],prompts:[]};
    const active=new Set();
    cfg.change=site=>{cfg.site=site;for(const controller of active)controller.abort();};
    const build=()=>officialIssuance({account,credential,requireVerified:async()=>({verified:cfg.site===account.saved,accountId:account.id,
      username:cfg.site,expectedUsername:account.saved}),allowed:()=>cfg.allow,watchSession:()=>{
        const controller=new AbortController();active.add(controller);return {signal:controller.signal,close:()=>active.delete(controller)};
      },request:(target,options)=>{assert.equal(target,url);assert.equal(options.credentials,'include');assert.equal(options.redirect,'error');
        assert.equal(options.headers.Authorization,undefined);cfg.requests.push(options);return options.method==='POST'?cfg.post():cfg.get();},
      confirm:async entry=>{cfg.prompts.push(entry);return typeof cfg.confirm==='function'?cfg.confirm():cfg.confirm;},now:()=>cfg.time});
    const instance=build();
    return {account,cfg,build,instance,prepare:async()=>{const result=await instance.mcp(prepare,signal());assert.equal(result.outcome,'awaiting_local_confirmation');return result.pending.id;}};
  }
  return {credential,model,probes,fail:value=>{fail=value;}};
}

test('list and preparation are verified and scoped; native approval saves exactly once in the requested vault',async t=>{
  const {model,credential,probes}=fixture(t),a=model('alice'),b=model('bob');
  const list=await b.instance.mcp({action:'list'},signal());
  assert.deepEqual(list,{outcome:'ok',total:1,items:[{expiresAt:'2030-01-02T00:00:00.000Z'}]});
  const id=await a.prepare();assert.equal(a.cfg.requests.length,0);
  assert.equal((await b.instance.approve(id)).outcome,'not_pending');
  assert.equal((await a.instance.mcp({action:'approve',id},signal())).outcome,'invalid');
  assert.equal((await a.instance.mcp(prepare,signal())).outcome,'busy');
  const results=await Promise.all([a.instance.approve(id),a.instance.approve(id)]);
  assert.deepEqual(results.map(r=>r.outcome),['saved','not_pending']);
  assert.equal(a.cfg.prompts[0].username,'alice');assert.equal(a.cfg.prompts[0].purpose,prepare.purpose);
  assert.deepEqual(JSON.parse(a.cfg.requests[0].body),{action:'create',name:prepare.purpose});
  assert.deepEqual(probes,['Bearer '+mockToken]);
  assert.deepEqual(credential.info(a.account),{configured:true,check:'available',provenance:'verified_session'});
  assert.equal(credential.info(b.account).configured,false);
  assert.equal((await credential.test(a.account)).outcome,'available');assert.equal(probes.length,2);
  assert.doesNotMatch(fs.readFileSync(path.join(a.account.dir,'official-api.json'),'utf8'),/fake-generation-fixture/);
  const status=await a.instance.mcp({action:'status'},signal());
  assert.equal(status.bearerIdentity,'not_verified');assert.doesNotMatch(JSON.stringify(status),/fake-generation-fixture|ciphertext/);
  a.account.saved='new-holder';assert.equal((await credential.test(a.account)).outcome,'locked');assert.equal(probes.length,2);
});

test('expiry, rejection, denied scope, cancelled requests and cookie changes cannot dispatch',async t=>{
  const {model}=fixture(t),a=model('alice');
  a.cfg.allow=false;assert.equal((await a.instance.mcp(prepare,signal())).outcome,'not_authorized');
  a.cfg.allow=true;a.cfg.site='bob';assert.equal((await a.instance.mcp(prepare,signal())).outcome,'verification_or_site_unavailable');
  a.cfg.site='alice';assert.equal((await a.instance.mcp(prepare,AbortSignal.abort())).outcome,'not_authorized');
  let id=await a.prepare();a.cfg.time+=120001;assert.equal((await a.instance.approve(id)).outcome,'not_pending');
  id=await a.prepare();a.cfg.confirm=false;assert.equal((await a.instance.approve(id)).outcome,'cancelled');
  id=await a.prepare();a.cfg.confirm=()=>{a.cfg.change('bob');a.cfg.change('alice');return true;};
  assert.equal((await a.instance.approve(id)).outcome,'cancelled');assert.equal(a.cfg.requests.length,0);
  a.cfg.confirm=true;a.cfg.get=()=>Response.json({}, {status:401});
  assert.equal((await a.instance.mcp({action:'list'},signal())).outcome,'site_unavailable');
  id=await a.prepare();a.cfg.post=()=>Response.json({error:mockToken},{status:401});
  assert.equal((await a.instance.approve(id)).outcome,'rejected');
});

test('post-dispatch identity drift, timeout and vault failure leave old credential and block retries across restart',async t=>{
  const {model,credential,fail}=fixture(t),a=model('alice');
  await credential.save(a.account,'fake-existing');
  const vault=path.join(a.account.dir,'official-api.json'),old=fs.readFileSync(vault,'utf8');
  fail(true);assert.equal((await a.instance.approve(await a.prepare())).outcome,'storage_failed');assert.equal(a.cfg.requests.length,0);
  fail(false);a.cfg.post=()=>{a.cfg.change('bob');return Response.json({token:mockToken});};
  assert.equal((await a.instance.approve(await a.prepare())).outcome,'uncaptured');
  a.cfg.site='alice';assert.equal((await a.instance.mcp(prepare,signal())).outcome,'check_official_site');
  assert.equal((await a.instance.acknowledge()).outcome,'acknowledged');a.cfg.post=()=>{throw Error(mockToken);};
  assert.equal((await a.instance.approve(await a.prepare())).outcome,'unknown');
  assert.equal((await a.build().mcp(prepare,signal())).outcome,'check_official_site');assert.equal(a.cfg.requests.length,2);
  await a.instance.acknowledge();a.cfg.post=()=>Response.json({token:mockToken});fail('token');
  assert.equal((await a.instance.approve(await a.prepare())).outcome,'storage_failed');
  assert.equal(fs.readFileSync(vault,'utf8'),old);assert.equal((await a.build().mcp(prepare,signal())).outcome,'check_official_site');
});

test('private relay hook requires client auth and rejects browser origins, external relay and hidden listing',async t=>{
  const clientToken='fixture-client-'+ 'c'.repeat(32),bridgeToken='fixture-bridge-'+ 'b'.repeat(32);
  let calls=0;const servers=[];
  t.after(()=>Promise.all(servers.map(server=>new Promise(resolve=>server.close(resolve)))));
  const launch=async desktop=>{
    const {server}=createRelay({clientToken,bridgeToken,desktop,officialTokens:async()=>{calls++;return {outcome:'ok'};}});
    servers.push(server);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return {url:'http://127.0.0.1:'+server.address().port,clientToken};
  };
  const desktop=await launch(true),external=await launch(false);
  const payload=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'xutu_official_tokens',arguments:{action:'status'}}});
  const send=(headers,body=payload)=>fetch(desktop.url+'/mcp',{method:'POST',headers,body});
  assert.equal((await send({Authorization:'Bearer '+bridgeToken})).status,401);
  assert.equal((await send({Authorization:'Bearer '+clientToken,Origin:'chrome-extension://'+'a'.repeat(32)})).status,403);
  const listing=await (await send({Authorization:'Bearer '+clientToken},JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'}))).json();
  assert.ok(!listing.result.tools.some(tool=>tool.name==='xutu_official_tokens'));
  await assert.rejects(call(external,'xutu_official_tokens',{action:'status'}));assert.equal(calls,0);
  assert.deepEqual(await call(desktop,'xutu_official_tokens',{action:'status'}),{outcome:'ok'});assert.equal(calls,1);
});