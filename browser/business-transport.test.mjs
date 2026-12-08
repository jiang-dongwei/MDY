import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {documentedBusiness} from './desktop/business-transport.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-api-production-fixture-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const state={confirms:0,posts:0,gets:0,verified:true,assigned:true,confirm:true,status:'等待',response:201,apply:true};
  const make=(id='abc')=>documentedBusiness({root,account:{id},allowed:()=>true,
    requireVerified:async()=>({verified:state.verified,username:'alice',expectedUsername:'alice',accountId:id}),
    credential:{businessIdentity:()=>state.assigned?{username:'alice',id:'fixture-id'}:null,businessToken:()=> 'fixture-token'},
    async confirm(){state.confirms++;return state.confirm;},async request(url,options){
      assert.equal(new URL(url).origin,'https://plan.fpgabbs.cn');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,'Bearer fixture-token');
      if(options.method==='POST'){
        state.posts++;assert.equal(new URL(url).pathname,'/api/v1/tasks/update');
        assert.deepEqual(JSON.parse(options.body),{id:'task',changes:{status:'进行中'}});
        if(state.apply)state.status='进行中';
        return Response.json({}, {status:state.response});
      }
      state.gets++;
      return Response.json({items:[{id:'task',status:state.status,targetDate:'',token:'fixture-not-returned'}]});
    }});
  const rpc=(api,id='abc')=>(action,args={})=>api.run({accountId:id,action,...args},new AbortController().signal);
  const input={items:[{id:'task',changes:{status:'进行中'}}]};
  return {state,make,rpc,input,call:rpc(make())};
}

test('fixed origin reads require assignment, matching session and exact account',async t=>{
  const {call,state}=fixture(t);
  state.assigned=false;assert.equal((await call('read',{resource:'tasks'})).outcome,'unavailable');
  state.assigned=true;state.verified=false;assert.equal((await call('read',{resource:'tasks'})).outcome,'unavailable');
  state.verified=true;assert.equal((await call('read',{resource:'../tasks'})).outcome,'invalid');
  assert.equal(state.gets,0);
  assert.deepEqual(await call('read',{resource:'tasks',size:1}),{outcome:'read',assignment:'user_selected',items:[{id:'task',status:'等待',targetDate:''}]});
});

test('another account or unverified session cannot approve an existing API preview',async t=>{
  const {call,state,input}=fixture(t);
  const p=await call('preview',input);
  assert.equal((await call('execute',{accountId:'different',previewId:p.previewId,approval:'1'})).outcome,'unavailable');
  state.verified=false;
  assert.equal((await call('execute',{previewId:p.previewId,approval:'1'})).outcome,'unavailable');
  assert.equal(state.confirms,0);assert.equal(state.posts,0);
});

test('single native confirmation; fields checked once before POST and one observation after uncertain 201',async t=>{
  const {call,state,input}=fixture(t);
  const p=await call('preview',input);assert.equal(p.outcome,'preview');assert.equal(state.posts,0);
  const r=await call('execute',{previewId:p.previewId,approval:'1'});
  assert.equal(r.results[0].outcome,'observed_unconfirmed');assert.equal(state.confirms,1);assert.equal(state.posts,1);assert.equal(state.gets,3);
  assert.equal((await call('execute',{previewId:p.previewId,approval:'1'})).outcome,'preview_expired_or_changed');
});

test('stale fields prevent dispatch and unknown writes block subsequent dispatch across instances',async t=>{
  const {state,make,rpc,input,call}=fixture(t);
  let p=await call('preview',input);state.status='待验收';
  assert.equal((await call('execute',{previewId:p.previewId,approval:'1'})).results[0].outcome,'changed');assert.equal(state.posts,0);
  p=await call('preview',input);state.apply=false;
  assert.equal((await call('execute',{previewId:p.previewId,approval:'1'})).results[0].outcome,'unknown');
  const other=rpc(make('def'),'def'),next=await other('preview',input);
  assert.equal((await other('execute',{previewId:next.previewId,approval:'1'})).results[0].outcome,'busy_or_needs_review');assert.equal(state.posts,1);
});