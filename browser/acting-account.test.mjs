import test from 'node:test';
import assert from 'node:assert/strict';
import {actingAccount} from './modules/acting-account.mjs';
import {workflow} from './modules/workflow.mjs';

function fixture(scope=['a','b']){
  const calls=[];
  const state={scope,check:id=>({accountId:id,username:id,expectedUsername:id,actor:'同名',verified:true})};
  return {calls,state,run:args=>actingAccount(args,{ids:()=>state.scope,check:id=>{calls.push(id);return state.check(id);}})};
}

test('unambiguous account can be selected automatically; multiple accounts never probe each other',async()=>{
  const {calls,state,run}=fixture();
  const selection=await run({actor:'同名'});
  assert.equal(selection.outcome,'choose_account');assert.deepEqual(selection.accountIds,['a','b']);
  assert.match(selection.next,/明确选择/);
  assert.equal((await run({accountId:'outside'})).outcome,'account_not_authorized');
  assert.deepEqual(calls,[]);
  state.scope=['a'];assert.deepEqual(await run({}),{outcome:'selected',accountId:'a',username:'a',actor:'同名'});
  assert.deepEqual(calls,['a']);
});

test('explicit account is pinned even on mismatched identity, denied checks, or revoked scope',async()=>{
  const {calls,state,run}=fixture();
  assert.equal((await run({accountId:'a',actor:'b'})).outcome,'actor_mismatch');
  state.check=()=>{throw Error('site denied');};
  assert.equal((await run({accountId:'a'})).outcome,'identity_unverified');
  state.check=()=>{state.scope=['b'];return {accountId:'a',verified:true,username:'a',expectedUsername:'a',actor:'同名'};};
  assert.equal((await run({accountId:'a'})).outcome,'account_not_authorized');
  assert.deepEqual(calls,['a','a','a']);
  assert.match(workflow('accounts').join(' '),/不能因权限不足换号、代批/);
});