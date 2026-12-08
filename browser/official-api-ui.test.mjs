import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {guideTopics,guidePhrases} from './desktop/guide-phrases.mjs';
import {connectAccount} from './desktop/connect-account.mjs';

const source=name=>fs.readFileSync(new URL('./desktop/'+name,import.meta.url),'utf8');
function fixture(t,handler){
  const dom=new JSDOM(source('rail.html'),{runScripts:'outside-only',url:'https://fixture.invalid/?panel=1'});
  t.after(()=>dom.window.close());
  const {window}=dom,calls=[],callbacks={};
  window.ResizeObserver=class {observe(){}};
  window.desk={onPanel:fn=>{callbacks.panel=fn;},onHidden:fn=>{(callbacks.hidden??=[]).push(fn);},onAddress(){},onState(){},async action(op,value){
    calls.push([op,value]);return op==='state'?{id:'a'}:handler(op,value);
  }};
  window.eval(['ui-kit.js','ui-accounts.js','ui-connection.js','ui-guide.js','rail.js'].map(source).join('\n')+'\nfunction locationFocus(){} function draw(model){state=model;}');
  return {doc:window.document,calls,callbacks};
}
test('connection shows one masked token field and one validation action once MCP is connected',async t=>{
  const {doc,calls,callbacks}=fixture(t,(op,value)=>{
    if(op==='accounts')return [{id:'a',name:'示例账号',account:'sample',identity:{verified:true}},{id:'b',name:'另一个账号',account:'other'}];
    if(op==='accessIds')return ['a'];
    if(op==='accountRowState')return {verified:true};
    if(op==='connectOne')return {registered:true};
    if(op==='officialApiInfo')return {configured:true,check:'available'};
    if(op==='officialApiVerify')return {configured:true,check:'available',outcome:value.token?'unauthorized':'available'};
  });
  await sleep(0);callbacks.panel('connect');await sleep(0);
  assert.equal(doc.querySelector('#body input'),null);
  const rows=doc.querySelectorAll('.connection-account');assert.equal(rows.length,2);
  rows[1].querySelectorAll('button')[0].click();await sleep(0);
  assert.deepEqual(calls.at(-1),['connectionSettings','b']);
  rows[1].querySelectorAll('button')[1].click();await sleep(0);
  assert.deepEqual(calls.at(-1),['connectOne','b']);
  callbacks.panel('apiSettings');await sleep(0);
  const buttons=[...doc.querySelectorAll('#body button')],field=doc.querySelector('#body input');
  assert.deepEqual(buttons.map(b=>b.textContent),['验证']);assert.equal(field.type,'password');
  assert.equal(doc.querySelectorAll('#body details').length,0);
  field.value='fixture-bad';buttons[0].click();assert.equal(field.value,'');await sleep(0);
  assert.equal(field.placeholder,'已保存');assert.match(doc.querySelector('#body [role=status]').textContent,/无效/);
  buttons[0].click();await sleep(0);
  assert.deepEqual(calls.filter(([op])=>op==='officialApiVerify').map(([,value])=>({...value})),[{id:'a',token:'fixture-bad'},{id:'a',token:''}]);
  field.value='unsent';for(const fn of callbacks.hidden)fn();assert.equal(field.value,'');
});
test('account rows enter and logout by profile; login still automatically remembers password',async t=>{
  let verified=true;
  const {doc,calls,callbacks}=fixture(t,op=>{
    if(op==='accounts')return [{id:'a',name:'示例账号',account:'sample',identity:{verified}},{id:'b',name:'另一个账号',account:'other'}];
    if(op==='accountRowState')return {verified:true};
    if(op==='logout'){verified=false;return;}
    if(op==='signIn')return {verified:true,remembered:true};
  });
  const buttons=()=>[...doc.querySelectorAll('#body button')];
  await sleep(0);callbacks.panel('accounts');await sleep(0);
  assert.deepEqual(buttons().map(b=>b.textContent),['进入','登出','进入','登出','新增']);
  for(const [index,action] of [[2,'openAccountWindow'],[3,'logout']]){buttons()[index].click();await sleep(0);assert.deepEqual(calls.at(-1),[action,'b']);}
  buttons().at(-1).click();await sleep(0);assert.equal(calls.at(-1)[0],'newAccount');
  callbacks.panel('login');await sleep(0);
  assert.deepEqual(buttons().map(b=>b.textContent),['登录']);assert.equal(doc.querySelector('#body input[type=checkbox]'),null);
  const pass=doc.querySelector('#body input[type=password]');pass.value='fake-password';buttons()[0].click();
  assert.equal(pass.value,'');await sleep(0);
  assert.deepEqual({...calls.find(([op])=>op==='signIn')[1]},{account:'sample',password:'fake-password',remember:true});
});

test('guide is text only, copies every exact example and keeps section state',async t=>{
  const {doc,calls,callbacks}=fixture(t,op=>op==='guideTopics'?guideTopics:undefined);
  await sleep(0);callbacks.panel('guide');await sleep(0);
  assert.equal(doc.querySelectorAll('#body img').length,0);
  const topics=[...doc.querySelectorAll('.guide-topic')];assert.equal(topics.length,4);
  topics.at(-1).open=true;
  for(const button of doc.querySelectorAll('[data-phrase]')){
    assert.equal(button.closest('.guide-phrase').querySelector('p').textContent,guidePhrases[button.dataset.phrase]);
    button.click();await sleep(0);assert.deepEqual(calls.at(-1),['copyGuidePhrase',button.dataset.phrase]);
  }
  callbacks.panel('guide');await sleep(0);assert.equal([...doc.querySelectorAll('.guide-topic')].at(-1).open,true);
});

test('one-click reuses setup and grants only the verified target, including recovery configuration cases',async()=>{
  for(const scenario of ['fresh','existing','manual','wrong','changed']){
    const scope=['a'],events=[];
    const run=()=>connectAccount('b',{
      inspect:async id=>{events.push(['verify',id]);const username=scenario==='changed'&&events.length>1?'other':'b';return {accountId:scenario==='wrong'?'a':id,verified:true,username,expectedUsername:username};},
      setup:async id=>{events.push(['setup',id]);return {registered:scenario!=='manual'};},
      grant:async id=>{events.push(['grant',id]);scope.push(id);}
    });
    if(['wrong','changed'].includes(scenario)){await assert.rejects(run());assert.deepEqual(scope,['a']);}
    else{assert.equal((await run()).registered,scenario!=='manual');assert.deepEqual(scope,['a','b']);assert.deepEqual(events.map(([verb])=>verb),['verify','setup','verify','grant']);}
    assert.ok(events.every(([,id])=>id==='b'));
  }
});