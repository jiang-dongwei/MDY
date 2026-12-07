import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {JSDOM} from 'jsdom';

const source=name=>fs.readFileSync(new URL('./desktop/'+name,import.meta.url),'utf8');
function fixture(t,handler){
  const dom=new JSDOM(source('rail.html'),{runScripts:'outside-only',url:'https://fixture.invalid/?panel=1'});
  t.after(()=>dom.window.close());
  const {window}=dom,calls=[],callbacks={};
  window.ResizeObserver=class {observe(){}};
  window.desk={onPanel:fn=>{callbacks.panel=fn;},onHidden:fn=>{(callbacks.hidden??=[]).push(fn);},onAddress(){},onState(){},async action(op,value){
    calls.push([op,value]);return op==='state'?{id:'a'}:handler(op,value);
  }};
  window.eval(['ui-kit.js','ui-accounts.js','ui-connection.js','rail.js'].map(source).join('\n')+'\nfunction locationFocus(){} function draw(model){state=model;}');
  return {doc:window.document,calls,callbacks};
}
test('connection shows one masked token field and one validation action once MCP is connected',async t=>{
  const {doc,calls,callbacks}=fixture(t,(op,value)=>{
    if(op==='accounts')return [{id:'a',name:'示例账号',account:'sample',identity:{verified:true}},{id:'b',name:'另一个账号',account:'other'}];
    if(op==='accessIds')return ['a'];
    if(op==='officialApiInfo')return {configured:true,check:'available'};
    if(op==='officialApiVerify')return {configured:true,check:'available',outcome:value.token?'unauthorized':'available'};
  });
  await sleep(0);callbacks.panel('connect');await sleep(0);
  const buttons=[...doc.querySelectorAll('#body button')],field=doc.querySelector('#body input');
  assert.deepEqual(buttons.map(b=>b.textContent),['验证']);assert.equal(field.type,'password');
  assert.equal(doc.querySelectorAll('#body details').length,0);
  field.value='fixture-bad';buttons[0].click();assert.equal(field.value,'');await sleep(0);
  assert.equal(field.placeholder,'已保存');assert.match(doc.querySelector('#body [role=status]').textContent,/无效/);
  buttons[0].click();await sleep(0);
  assert.deepEqual(calls.filter(([op])=>op==='officialApiVerify').map(([,value])=>({...value})),[{id:'a',token:'fixture-bad'},{id:'a',token:''}]);
  field.value='unsent';for(const fn of callbacks.hidden)fn();assert.equal(field.value,'');
});
test('account buttons are 登录 and 退出; login still automatically remembers password',async t=>{
  let verified=true;
  const {doc,calls,callbacks}=fixture(t,op=>{
    if(op==='accounts')return [{id:'a',name:'示例账号',account:'sample',identity:{verified}}];
    if(op==='logout'){verified=false;return;}
    if(op==='signIn')return {verified:true,remembered:true};
  });
  const buttons=()=>[...doc.querySelectorAll('#body button')];
  await sleep(0);callbacks.panel('accounts');await sleep(0);
  assert.deepEqual(buttons().map(b=>b.textContent),['退出','登录']);
  buttons()[0].click();await sleep(0);assert.ok(calls.some(([op])=>op==='logout'));
  callbacks.panel('login');await sleep(0);
  assert.deepEqual(buttons().map(b=>b.textContent),['登录']);assert.equal(doc.querySelector('#body input[type=checkbox]'),null);
  const pass=doc.querySelector('#body input[type=password]');pass.value='fake-password';buttons()[0].click();
  assert.equal(pass.value,'');await sleep(0);
  assert.deepEqual({...calls.find(([op])=>op==='signIn')[1]},{account:'sample',password:'fake-password',remember:true});
});