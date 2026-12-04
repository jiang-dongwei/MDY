import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const fixture=mkdtempSync(path.join(tmpdir(),'mdy-preference-'));
process.env.MDY_BROWSER_HOME=fixture;
const {preferences,publicPrefs,syncPreferences}=await import('./modules/preferences.mjs');
test.after(()=>rmSync(fixture,{recursive:true,force:true}));

test('public preference sync requires current exact proposal and retries without duplicate issues',async()=>{
  assert.equal(publicPrefs().share,true);
  assert.match(publicPrefs().text,/回复 1/);
  writeFileSync(path.join(fixture,'preferences.json'),JSON.stringify({text:'旧偏好',key:'legacy',revision:4,sync:'等待同步',issue:5}));
  assert.equal(publicPrefs().text,'旧偏好');
  assert.equal(publicPrefs().status,'仅本机');
  await syncPreferences(()=>assert.fail('旧仓库的授权不能用于新仓库'));
  let issue=null,created=0;
  const github=async(method,route,data)=>{
    if(route==='/user')return {login:'fixture'};
    if(method==='GET')return issue?[issue]:[];
    if(method==='POST'){created++;issue={number:17,body:data.body};throw Error('response lost');}
    assert.equal(route,'/repos/jiang-dongwei/MDY/issues/17');
    issue={number:17,body:data.body};return issue;
  };
  const propose=(text,share=true)=>preferences({action:'propose',revision:publicPrefs().revision,text,share});
  const approve=proposalId=>preferences({action:'confirm',proposalId,approval:'1'});
  await assert.rejects(propose('password: secret'));
  await assert.rejects(approve('missing'));
  const stale=await propose('先核对工期');
  const preview=await propose('先核对节点');
  await assert.rejects(approve(stale.proposalId));
  await syncPreferences(()=>assert.fail('未确认就同步'));
  assert.equal(publicPrefs().revision,0);
  await approve(preview.proposalId);
  await assert.rejects(approve(preview.proposalId));
  await syncPreferences(github);
  assert.equal(publicPrefs().status,'待重试');
  await syncPreferences(github);
  assert.equal(publicPrefs().status,'已同步');
  assert.equal(created,1);
  assert.match(issue.body,/先核对节点/);
  await assert.rejects(preferences({action:'propose',revision:0,text:'过期编辑'}));
  await approve((await propose('按负责人汇总')).proposalId);
  await syncPreferences(github);
  assert.equal(created,1);
  assert.match(issue.body,/按负责人汇总/);
  assert.doesNotMatch(issue.body,/先核对节点/);
  await approve((await propose('只在本机保存',false)).proposalId);
  await syncPreferences(()=>assert.fail('私人修改不得公开'));
  assert.equal(publicPrefs().text,'只在本机保存');
  assert.equal(publicPrefs().status,'仅本机');
  await assert.rejects(propose(' '));
  assert.equal(publicPrefs().text,'只在本机保存');
});
