import assert from 'node:assert/strict';
import test from 'node:test';
import {direct} from '../browser/bridge.mjs';
import {ApiAdapter} from '../extension/api.js';

const id='fixture-plan', planPath='/api/plans/'+id, route=planPath+'/collaborators';
const owner='Owner', existing=['Existing A','Existing B'], added='New Assistant';
const roles={technical:'tech-user',business:'business-user'};

function fixture({members=[owner,...existing],canManage=true,actor=owner,role='user',readback}={}){
 const record={id,revision:4,current:{planOwner:owner,title:'Fixture plan'},collaborators:existing};
 // The owner may be displayed as a member but need not be in the selectable accounts.
 const accounts=[...existing,added].map((name,index)=>({name,username:'user-'+index}));
 const posts=[],calls=[];
 let submitChecks=0;
 const api=new ApiAdapter(async(path,method='GET',body)=>{
  calls.push([method,path]);
  if(method==='GET'&&path==='/api/session')return {actor,role};
  if(method==='GET'&&path===planPath)return structuredClone(record);
  assert.equal(path,route);
  if(method==='POST'){
   assert.equal(submitChecks,1);
   posts.push(body);
   return {ok:true};
  }
  assert.equal(method,'GET');
  return structuredClone(posts.length?readback:{canManage,accounts,members,roles});
 },{beforeSubmit:()=>{submitChecks++;}});
 const step={id:'add',op:'plan.addOtherAssistant',target:{id,version:record.revision},params:{assistant:added}};
 return {step,calls,posts,submitChecks:()=>submitChecks,
  run:(mode='execute',assistant=added)=>api.run({...step,params:{assistant}},{mode,requestId:'fixture-request'})};
}

for(const includeOwner of [true,false]){
 test(`adds other assistant with owner ${includeOwner?'present':'absent'} in collaborator settings`,async()=>{
  const members=includeOwner?[owner,...existing]:existing;
  const savedMembers=[added,...existing.toReversed(),...(includeOwner?[owner]:[])];
  const f=fixture({members,readback:{members:savedMembers,roles}});
  const preview=await f.run('preview');
  assert.equal(preview.serverVerified,false);
  assert.deepEqual(preview.data.membersBefore,members);
  assert.deepEqual(preview.data.permission,{decision:'direct',basis:'plan.collaborators.canManage',writeAttempted:false});
  assert.equal(direct({command:{steps:[f.step]},result:{status:'success',steps:[preview]}}),true);
  assert.deepEqual(f.posts,[]);
  assert.equal(f.submitChecks(),0);

  const result=await f.run();
  assert.equal(result.serverVerified,true);
  assert.deepEqual(f.posts,[{usernames:['user-0','user-1','user-2'],technicalAssistant:roles.technical,businessAssistant:roles.business}]);
  assert.deepEqual(f.calls.slice(-3),[['GET',route],['POST',route],['GET',route]]);
 });
}

test('adding a collaborator already present is a verified no-op',async()=>{
 const f=fixture({members:[owner,...existing,added]});
 const result=await f.run();
 assert.equal(result.serverVerified,true);
 assert.equal(result.noChange,true);
 assert.deepEqual(f.calls.filter(([,path])=>path===route),[['GET',route]]);
 assert.deepEqual(f.posts,[]);
 assert.equal(f.submitChecks(),0);
});

test('both preview and execute require explicit collaborator-management permission',async()=>{
 for(const options of [{canManage:false},{canManage:null},{canManage:'true'},{actor:existing[0]}]){
  const f=fixture(options);
  for(const mode of ['preview','execute'])await assert.rejects(f.run(mode),{code:'PERMISSION_DENIED',outcome:'not_executed'});
  assert.deepEqual(f.posts,[]);
  assert.equal(f.submitChecks(),0);
 }
});

test('the plan owner cannot be added as an other assistant',async()=>{
 const f=fixture();
 await assert.rejects(f.run('execute',owner),{code:'INVALID_SCHEMA',outcome:'not_executed'});
 assert.deepEqual(f.posts,[]);
 assert.equal(f.submitChecks(),0);
});

test('missing or unexpected collaborators or changed assistant roles are unconfirmed, without retry',async()=>{
 for(const readback of [
  {members:[owner,existing[0],added],roles},
  {members:[...existing,added,'Unexpected'],roles},
  {members:[...existing,added],roles:{...roles,technical:'other-tech'}},
  {members:[...existing,added],roles:{...roles,business:'other-business'}}
 ]){
  const f=fixture({readback});
  await assert.rejects(f.run(),{code:'SERVER_NOT_CONFIRMED',outcome:'unconfirmed'});
  assert.equal(f.posts.length,1);
 }
});