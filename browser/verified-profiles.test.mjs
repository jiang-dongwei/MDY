import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {verifiedProfiles} from './desktop/verified-profiles.mjs';
import {profileIdentity} from './desktop/identity.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-verified-profiles-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rows=['a','b','c'].map(id=>({id,dir:path.join(root,id),name:'账号1'}));
  const vault=new Map();
  const build=()=>verifiedProfiles(root,{profiles:()=>rows,loginInfo:a=>({account:vault.get(a.id)?.account||'',saved:vault.has(a.id),locked:a.locked}),canAdopt:a=>!a.granted});
  const active=()=>JSON.parse(fs.readFileSync(path.join(root,'active-profile.json'))).id;
  return {root,rows,registry:build(),build,vault,active};
}

test('first foreground web login adopts its own partition by username, not display name',t=>{
  const {rows:[a,b,c],registry,build,active,root}=fixture(t);
  const one={username:'alice',actor:'同名'},two={username:'bob',actor:'同名'};
  assert.equal(registry.describe(a).name,'登录计划站');
  assert.equal(registry.observe(a,one).outcome,'unbound');
  assert.equal(fs.existsSync(path.join(root,'active-profile.json')),false);
  assert.equal(registry.observe(a,one,{foreground:true}).outcome,'verified');
  assert.equal(active(),a.id);
  assert.deepEqual(build().observe(c,one,{foreground:true}),{outcome:'duplicate',target:a.id});
  assert.equal(build().bound(c),null);
  assert.equal(registry.observe(b,two,{foreground:true}).outcome,'verified');
  assert.equal(active(),b.id);
  assert.equal(registry.observe(a,one).outcome,'verified');
  assert.equal(active(),b.id);
  assert.equal(registry.describe(a).name,registry.describe(b).name);
  assert.notEqual(registry.describe(a).account,registry.describe(b).account);
  assert.deepEqual(registry.observe(a,two,{foreground:true}),{outcome:'mismatch',target:b.id});
  assert.equal(active(),b.id);assert.equal(registry.bound(a).username,'alice');
  assert.equal(registry.observe(a,{...one,actor:'新显示名'},{foreground:true}).outcome,'verified');
  assert.equal(registry.describe(a).name,'新显示名');assert.equal(active(),a.id);
});

test('adoption refuses unverified or already entitled neutral partitions',t=>{
  const {rows:[a,b,c],registry}=fixture(t);
  const site={username:'alice',actor:'Alice'};
  a.granted=true;b.locked=true;
  assert.equal(registry.observe(a,site,{foreground:true}).outcome,'unbound');
  assert.equal(registry.observe(b,site,{foreground:true}).outcome,'mismatch');
  assert.equal(registry.observe(c,{...site,mustChangePassword:true},{foreground:true}).outcome,'unverified');
  assert.equal(registry.observe(c,{actor:'Alice'},{foreground:true}).outcome,'unverified');
  for(const p of [a,b,c])assert.equal(registry.bound(p),null);
});

test('owned sign-in remembers only successful exact-username login and respects opt-out',async t=>{
  const {rows:[a,b],registry,vault}=fixture(t);
  let site,loginCalls=0,rememberCalls=0;
  const auth=p=>profileIdentity(p.id,()=>vault.get(p.id),async(route,body)=>{
    if(route==='/api/login'){loginCalls++;assert.equal(body.password,'fake-pass');return {};}
    assert.equal(route,'/api/session');return site;
  },async()=>{}, {observe:site=>registry.observe(p,site,{foreground:true})});
  const write=p=>record=>{rememberCalls++;vault.set(p.id,record);};
  const data={account:'alice',password:'fake-pass',remember:true},mine=auth(a);
  site={username:'wrong',actor:'Wrong'};
  await assert.rejects(mine.signIn(data,()=>{},write(a)),/未核验/);
  assert.equal(rememberCalls,0);assert.equal(registry.bound(a),null);
  site={username:'alice',actor:'Alice'};
  assert.deepEqual(await mine.signIn(data,()=>{},write(a)),{verified:true,remembered:true});
  assert.equal((await mine.requireVerified()).username,'alice');
  assert.equal(rememberCalls,1);assert.equal(vault.get(a.id).account,'alice');
  const binding=fs.readFileSync(path.join(a.dir,'verified-account.json'),'utf8');
  assert.doesNotMatch(binding,/fake-pass/);
  site={username:'bob',actor:'Bob'};
  assert.deepEqual(await auth(b).signIn({...data,account:'bob',remember:false},()=>{},write(b)),{verified:true,remembered:false});
  assert.equal(vault.has(b.id),false);assert.equal(loginCalls,3);
  await assert.rejects(mine.requireVerified(),/未核验/);
  assert.equal((await mine.inspect()).target,b.id);
});