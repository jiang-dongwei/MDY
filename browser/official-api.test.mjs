import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {officialAPI} from './desktop/official-api.mjs';

const example='fake-fixture-token';
const endpoint='https://plan.fpgabbs.cn/api/v1/tasks?page=1&size=1';
const json=(value,status=200)=>Response.json(value,{status});
function fixture(t,request){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-official-api-fixture-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const accounts=['a','b'].map(name=>({dir:path.join(root,name)}));
  const tokens=new Map();
  const protect=token=>{const ciphertext='fixture-ciphertext-'+tokens.size;tokens.set(ciphertext,token);return ciphertext;};
  const unprotect=ciphertext=>{if(!tokens.has(ciphertext))throw Error('fixture unprotect failure');return tokens.get(ciphertext);};
  const build=options=>officialAPI({request,protect,unprotect,...options});
  return {accounts,build,tokens};
}

test('persists only protected tokens by profile; a successful read does not imply identity or expiry',async t=>{
  const calls=[];
  const {accounts:[a,b],build}=fixture(t,(url,options)=>{
    calls.push([url,options]);
    return json({username:'different-account',expires:'2040-01-01',items:[]});
  });
  const client=build();
  assert.deepEqual(client.info(a),{configured:false,check:'unconfigured'});
  assert.deepEqual(await client.save(a,' '+example+' '),{configured:true,check:'available',outcome:'saved'});
  const [[url,options]]=calls;
  assert.equal(url,endpoint);
  assert.equal(options.method,'GET');
  assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');
  assert.equal(options.cache,'no-store');
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.headers,{Authorization:'Bearer '+example,Accept:'application/json'});
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a.dir,'official-api.json'),'utf8')),{protected:'fixture-ciphertext-0',check:'available'});
  const restarted=build();
  assert.deepEqual(restarted.info(a),{configured:true,check:'available'});
  assert.deepEqual(restarted.info(b),{configured:false,check:'unconfigured'});
  assert.deepEqual(await restarted.test(a),{configured:true,check:'available',outcome:'available'});
  assert.deepEqual(restarted.remove(a),{configured:false,check:'unconfigured',outcome:'removed'});
  assert.equal(calls.length,2); // Reading status and local removal do not call the API.
});

test('a failed replacement preserves the credential and rechecking reports fixed failure states',async t=>{
  let reply=()=>json({});
  const {accounts:[a],build}=fixture(t,()=>reply());
  const client=build();
  assert.equal((await client.save(a,example)).outcome,'saved');
  const location=path.join(a.dir,'official-api.json');
  const previous=fs.readFileSync(location,'utf8');
  reply=()=>json({error:example},401);
  assert.deepEqual(await client.save(a,'replacement-token'),{configured:true,check:'available',outcome:'unauthorized'});
  assert.equal(fs.readFileSync(location,'utf8'),previous);
  assert.equal((await client.save(a,'token\r\nextra')).outcome,'invalid');
  assert.deepEqual(await client.test(a),{configured:true,check:'unauthorized',outcome:'unauthorized'});
  for(const [response,check] of [
    [()=>json({},403),'forbidden'],[()=>json({},500),'unavailable'],
    [()=>Response.redirect('https://example.invalid/'),'unavailable'],
    [()=>new Response('<html>Sign in</html>',{headers:{'content-type':'text/html'}}),'unavailable'],
    [()=>{throw Error('sensitive '+example);},'unavailable']
  ]){
    reply=response;assert.deepEqual(await client.test(a),{configured:true,check,outcome:check});
  }
  assert.equal(JSON.parse(fs.readFileSync(location,'utf8')).protected,'fixture-ciphertext-0');
});

test('no cleartext fallback, and an unreadable credential can be removed locally',async t=>{
  const {accounts:[a],build}=fixture(t,()=>json({}));
  const client=build({protect:()=>{throw Error(example);}});
  assert.deepEqual(await client.save(a,example),{configured:false,check:'unconfigured',outcome:'storage'});
  assert.equal(fs.existsSync(a.dir),false);
  fs.mkdirSync(a.dir);
  fs.writeFileSync(path.join(a.dir,'official-api.json'),JSON.stringify({token:example,check:'available'}));
  assert.deepEqual(client.info(a),{configured:true,check:'locked'});
  assert.deepEqual(await client.test(a),{configured:true,check:'locked',outcome:'locked'});
  assert.equal(client.remove(a).outcome,'removed');
});

test('a stale verification does not undo removal by another window',async t=>{
  let finish;
  const {accounts:[a],build}=fixture(t,()=>json({}));
  await build().save(a,example);
  const first=build({request:()=>new Promise(resolve=>{finish=resolve;})});
  const inFlight=first.test(a);
  assert.equal(first.remove(a).outcome,'busy');
  assert.equal(build().remove(a).outcome,'removed');
  finish(json({}));
  assert.deepEqual(await inFlight,{configured:false,check:'unconfigured',outcome:'changed'});
});

test('inline verification cannot save or recheck against a target that loses verified identity',async t=>{
  const {accounts:[a,b],build}=fixture(t,()=>json({}));
  let owner='fixture-b';
  const client=build({owner:account=>account===b?owner:'fixture-a'});
  const changed={expected:'fixture-b',authorize:async()=>{owner='different';}};
  assert.equal((await client.save(b,example,changed)).outcome,'changed');
  assert.equal(client.info(b).configured,false);
  owner='fixture-b';
  assert.equal((await client.save(b,example,{expected:owner,authorize:async()=>{}})).outcome,'saved');
  assert.equal((await client.test(b,changed)).outcome,'changed');
  assert.equal(client.info(a).configured,false);
  assert.deepEqual(client.info(b),{configured:true,check:'available'});
});