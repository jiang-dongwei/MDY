import test from 'node:test';
import assert from 'node:assert/strict';
import {profileIdentity} from './desktop/identity.mjs';

function fixture(){
  const saved={account:'target',password:'fixture',enabled:false};
  let site={username:'wrong',actor:'同名'},deny=false,logins=0;
  const controller=profileIdentity('p',()=>saved,async(route,body)=>{
    if(route==='/api/session')return site;
    assert.equal(route,'/api/login');assert.equal(body.username,saved.account);logins++;
    if(deny)throw Error('账号或密码错误');
    site={username:'target',actor:'同名'};return {};
  },async()=>{});
  return {controller,set site(s){site=s;},set deny(v){deny=v;},count:()=>logins};
}
test('an existing session with a matching display name cannot substitute for the saved username',async()=>{
  const f=fixture();
  assert.equal((await f.controller.connect(false)).verified,false);assert.equal(f.count(),0);
  await assert.rejects(f.controller.requireVerified(),/登录身份不符/);
  const results=await Promise.all([f.controller.connect(true),f.controller.connect(true)]);
  assert.equal(f.count(),1);assert.ok(results.every(info=>info.verified));
  assert.equal((await f.controller.requireVerified()).username,'target');
  f.site={actor:'同名',username:'wrong'};
  await assert.rejects(f.controller.requireVerified(),/登录身份不符/);
});
test('failed sign-in and mandatory verification both keep business tools blocked',async()=>{
  const f=fixture();f.deny=true;
  await assert.rejects(f.controller.connect(true),/密码错误/);
  await assert.rejects(f.controller.requireVerified(),/未核验/);
  f.site={actor:'同名',username:'target',mustChangePassword:true};
  assert.equal((await f.controller.connect(true)).session,'manual_verification');
  await assert.rejects(f.controller.requireVerified(),/本人验证/);
});

test('logout invalidates only its controller, blocks remembered login, and leaves stored credentials intact',async()=>{
  const calls=[],record={account:'alice',password:'fixture',enabled:true};
  let site={username:'alice',actor:'Alice'};
  const request=async route=>{calls.push(route);if(route==='/api/logout'){site=null;return {};}return site;};
  const one=profileIdentity('a',()=>record,request,async()=>{});
  const other=profileIdentity('b',()=>({...record,account:'bob'}),async()=>({username:'bob',actor:'Bob'}),async()=>{});
  let invalidations=0,marker=0;
  await one.logout(()=>invalidations++,()=>marker++);
  assert.equal(invalidations,1);assert.equal(marker,1);assert.equal(one.generation(),1);assert.equal(other.generation(),0);
  assert.equal((await one.connect(true)).verified,false);assert.equal((await other.inspect()).verified,true);
  assert.equal(calls.includes('/api/login'),false);assert.equal(record.password,'fixture');
});
