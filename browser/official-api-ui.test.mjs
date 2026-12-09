import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {connectAccounts,connectionPlan} from './desktop/connect-account.mjs';

const source=name=>fs.readFileSync(new URL('./desktop/'+name,import.meta.url),'utf8');
function fixture(t,handler){
  const dom=new JSDOM(source('rail.html'),{runScripts:'outside-only',url:'https://fixture.invalid/?panel=1'});
  t.after(()=>dom.window.close());
  const {window}=dom,calls=[],callbacks={};
  window.ResizeObserver=class {observe(){}};
  window.desk={onPanel:fn=>{callbacks.panel=fn;},onHidden:fn=>{(callbacks.hidden??=[]).push(fn);},onAddress(){},onState(){},async action(op,value){
    calls.push([op,value]);return op==='state'?{id:'a'}:handler(op,value);
  }};
  window.eval(['ui-kit.js','ui-accounts.js','ui-connection.js','ui-preferences.js','rail.js'].map(source).join('\n')+'\nfunction locationFocus(){} function draw(model){state=model;}');
  return {doc:window.document,calls,callbacks};
}
test('connection uses inline account settings, preserves masked drafts, and has just one footer action',async t=>{
  const {doc,calls,callbacks}=fixture(t,(op,value)=>{
    if(op==='accounts')return [{id:'a',name:'示例账号',account:'sample',identity:{verified:true}},{id:'b',name:'另一个账号',account:'other'}];
    if(op==='accessIds')return ['a'];
    if(op==='accountRowState')return {verified:true};
    if(op==='connect')return {registered:true,rows:[{id:'a',connected:true}]};
    if(op==='officialApiInfo')return {configured:true,check:'available'};
    if(op==='officialApiVerify')return {configured:true,check:'available',outcome:value.token?'unauthorized':'available'};
  });
  await sleep(0);callbacks.panel('connect');await sleep(0);
  const rows=doc.querySelectorAll('.connection-account');assert.equal(rows.length,2);
  for(const row of rows){assert.equal(row.querySelector('.connection-main').hidden,true);assert.equal(row.querySelector('.connection-heading button').textContent,'设置');}
  const footer=doc.querySelector('.connection-footer button.primary');
  assert.deepEqual([...doc.querySelectorAll('#body button')].filter(b=>b.textContent==='一键连接'),[footer]);
  rows[1].querySelector('button').click();await sleep(0);
  assert.deepEqual(calls.at(-1),['officialApiInfo','b']);
  const form=rows[1].querySelector('.connection-main'),field=form.querySelector('input');assert.equal(field.type,'password');
  field.value='fixture-bad';field.dispatchEvent(new doc.defaultView.Event('input'));
  rows[0].querySelector('button').click();await sleep(0);assert.equal(form.hidden,true);
  assert.equal(rows[0].querySelector('input').value,'');
  rows[1].querySelector('button').click();await sleep(0);assert.equal(field.value,'fixture-bad');
  for(const fn of callbacks.hidden||[])fn();callbacks.panel('connect');await sleep(0);
  const again=doc.querySelectorAll('.connection-account')[1];again.querySelector('button').click();await sleep(0);
  const next=again.querySelector('input'),verify=again.querySelector('.connection-main button');assert.equal(next.value,'fixture-bad');
  verify.click();assert.equal(next.value,'');await sleep(0);
  assert.equal(next.placeholder,'已保存');assert.match(again.querySelector('[role=status]').textContent,/无效/);
  verify.click();await sleep(0);
  assert.deepEqual(calls.filter(([op])=>op==='officialApiVerify').map(([,value])=>({...value})),[{id:'b',token:'fixture-bad'},{id:'b',token:''}]);
  doc.querySelector('.connection-footer button.primary').click();await sleep(0);
  assert.deepEqual(calls.at(-1),['connect',undefined]);
  assert.ok(!calls.some(([op])=>['connectionSettings','openAccountWindow','panel'].includes(op)));
});

test('ambiguous footer action offers unchecked choices without an extra connect button',async t=>{
  const {doc,calls,callbacks}=fixture(t,(op,value)=>{
    if(op==='accounts')return ['b','c'].map(id=>({id,account:id}));
    if(op==='accessIds')return [];
    if(op==='accountRowState')return {verified:false};
    if(op==='connect')return value?{rows:value.map(id=>({id,connected:true})),registered:true}:{choices:['b','c']};
  });
  await sleep(0);callbacks.panel('connect');await sleep(0);
  const button=doc.querySelector('.connection-footer button.primary');button.click();await sleep(0);
  const boxes=[...doc.querySelectorAll('.connection-choices input')];assert.equal(boxes.length,2);assert.ok(boxes.every(box=>!box.checked));
  button.click();await sleep(0);assert.equal(calls.filter(([op])=>op==='connect').length,1);
  boxes[1].checked=true;button.click();await sleep(0);assert.deepEqual([...calls.at(-1)[1]],['c']);
  assert.equal(doc.querySelector('.connection-choices'),null);
});
test('partial results name the unconnected account; retry submits only that account',async t=>{
  const {doc,calls,callbacks}=fixture(t,(op,value)=>{
    if(op==='accounts')return [{id:'a',account:'first'},{id:'b',account:'second'}];
    if(op==='accessIds')return ['a'];
    if(op==='connect')return {registered:true,rows:value?[{id:'b',connected:true}]:[{id:'a',connected:true},{id:'b',connected:false,message:'未核验'}]};
  });
  await sleep(0);callbacks.panel('connect');await sleep(0);
  const btn=doc.querySelector('.connection-footer .primary');btn.click();await sleep(0);
  assert.match(doc.querySelector('#message').textContent,/未连接 1 个。second：未核验/);
  assert.equal(btn.textContent,'重试未连接账号');btn.click();await sleep(0);
  assert.deepEqual([...calls.at(-1)[1]],['b']);assert.equal(doc.querySelector('#message').textContent,'本次工作区已连接 2 个');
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

test('rail puts accounts before connection and Rules tabs keep separate drafts and saves',async t=>{
  const {doc,calls,callbacks}=fixture(t,(op,value)=>({prefsRead:{text:'personal',revision:4,templatePlanURL:'https://example.test/'},rulesRead:{labels:{schedule:'排期',identity:'身份'},sections:{schedule:'global',identity:'identity'},revision:7},prefsSave:{revision:5},rulesSave:{revision:8}})[op]);
  assert.deepEqual([...doc.querySelectorAll('#rail button')].map(b=>b.dataset.op),['accounts','connect','rules','copyDom','updates','settings','github']);
  assert.equal(doc.querySelector('[data-op=rules] span').textContent,'\ue8f1');
  callbacks.panel('rules');await sleep(0);
  const tab=n=>[...doc.querySelectorAll('.rules-tabs button')][n], field=()=>doc.querySelector('textarea');
  const edit=(f,text)=>{f.value=text;f.dispatchEvent(new doc.defaultView.Event('input'));};
  assert.equal(field().value,'personal');assert.equal(doc.querySelectorAll('#body .primary').length,1);
  edit(field(),'personal draft');tab(1).click();await sleep(0);edit(field(),'global draft');
  const select=doc.querySelector('select');select.value='identity';select.dispatchEvent(new doc.defaultView.Event('change'));await sleep(0);
  assert.equal(field().value,'identity');tab(0).click();await sleep(0);assert.equal(field().value,'personal draft');
  doc.querySelector('#body .primary').click();await sleep(0);
  assert.equal(calls.find(([op])=>op==='prefsSave')[1].text,'personal draft');
  tab(1).click();await sleep(0);const selector=doc.querySelector('select');selector.value='schedule';selector.dispatchEvent(new doc.defaultView.Event('change'));await sleep(0);
  assert.equal(field().value,'global draft');doc.querySelector('#body .primary').click();await sleep(0);
  assert.equal(calls.find(([op])=>op==='rulesSave')[1].section,'schedule');
});

test('connection plan never silently adds all named accounts',()=>{
  const ids=['a','b','c'];
  assert.deepEqual(connectionPlan(ids,['b','a'],'c'),{targets:['a','b','c']});
  assert.deepEqual(connectionPlan(ids,[],'b'),{targets:['b']});
  assert.deepEqual(connectionPlan(['c'],[],null),{targets:['c']});
  assert.deepEqual(connectionPlan(ids,[],null),{choices:ids});
  assert.deepEqual(connectionPlan(ids,['a'],'a',['b','b']),{targets:['b']});
  assert.throws(()=>connectionPlan(ids,[],null,['other']));
});

test('one-click registers once and adds only targets with matching before and after bridge receipts',async()=>{
  for(const scenario of ['fresh','manual','wrong','changed','noBridge']){
    const scope=['a'],events=[];
    const run=()=>connectAccounts(['b','c'],{
      start:async id=>events.push(['start',id]),probe:async(id,user)=>scope.includes(id)&&user===id,
      inspect:async id=>{const username=scenario==='changed'&&events.some(([verb])=>verb==='setup')?'other':id;events.push(['verify',id]);return {accountId:scenario==='wrong'?'a':id,bridge:scenario==='noBridge'?'offline':'connected',verified:true,username,actor:username,expectedUsername:username};},
      setup:async ()=>{events.push(['setup']);return {registered:scenario!=='manual'};},
      grant:async ids=>{events.push(['grant',...ids]);scope.push(...ids);}
    });
    if(['wrong','changed','noBridge'].includes(scenario)){assert.ok((await run()).rows.every(r=>!r.connected));assert.deepEqual(scope,['a']);}
    else{const result=await run();assert.equal(result.registered,scenario!=='manual');assert.ok(result.rows.every(r=>r.connected));assert.deepEqual(scope,['a','b','c']);assert.equal(events.filter(([verb])=>verb==='setup').length,1);}
    assert.ok(events.every(([, ...ids])=>ids.every(id=>['b','c'].includes(id))));
  }
});