import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {JSDOM} from 'jsdom';

const source=name=>fs.readFileSync(new URL('./desktop/'+name,import.meta.url),'utf8');

test('connection popover keeps official API controls collapsed and scoped per account',async t=>{
  const dom=new JSDOM(source('rail.html'),{runScripts:'outside-only',url:'https://fixture.invalid/?panel=1'});
  t.after(()=>dom.window.close());
  const {window}=dom,doc=window.document;
  const calls=[],callbacks={};
  let check='unconfigured',generation;
  window.desk={
    onPanel:fn=>{callbacks.panel=fn;},onHidden:fn=>{(callbacks.hidden??=[]).push(fn);},
    onAddress(){},onState(){},onOfficialPrepared:fn=>{callbacks.prepared=fn;},
    async action(op,value){
      calls.push([op,value]);
      switch(op){
        case 'state':return {id:'a'};
        case 'accounts':return [{id:'a',name:'示例账号',account:'sample',identity:{verified:true}},{id:'b',name:'另一个账号',account:'other'}];
        case 'accessIds':return [];
        case 'officialApiInfo':return {configured:value==='a'&&check!=='unconfigured',check:value==='a'?check:'unconfigured',generation:value==='a'?generation:undefined};
        case 'officialApiOpen':return;
        case 'officialApiSave':assert.deepEqual({...value},{id:'a',token:'fake-ui-token'});check='available';return {configured:true,check,outcome:'saved'};
        case 'officialApiTest':assert.equal(value,'a');check='unauthorized';return {configured:true,check,outcome:check};
        case 'officialApiRemove':assert.equal(value,'a');check='unconfigured';return {configured:false,check,outcome:'removed'};
        case 'officialApiApprove':assert.equal(value,'fixture-intent');generation=null;check='available';return {outcome:'saved'};
        default:throw Error('Unexpected action: '+op);
      }
    }
  };
  window.ResizeObserver=class {observe(){}};
  window.eval(['ui-kit.js','ui-accounts.js','ui-connection.js','rail.js'].map(source).join('\n')+
    '\nfunction locationFocus(){} function draw(model){state=model;}');
  await sleep(0);
  callbacks.panel('connect');await sleep(0);
  const rows=[...doc.querySelectorAll('.official-api')];
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(row=>row.open),[false,false]);
  const state=row=>row.querySelector('.official-api-state').textContent;
  assert.deepEqual(rows.map(state),['未配置','未配置']);
  assert.equal(doc.querySelectorAll('#rail [data-op^="official"]').length,0);
  assert.ok([...doc.querySelectorAll('.connection-main > button')].some(button=>button.textContent==='连接'));
  assert.equal(doc.querySelector('.connection-extra').open,false);
  const button=(row,text)=>[...row.querySelectorAll('button')].find(el=>el.textContent===text);
  assert.equal(button(rows[0],'获取令牌').hidden,false);
  assert.equal(button(rows[1],'获取令牌').hidden,true);
  rows[0].open=true;
  button(rows[0],'获取令牌').click();await sleep(0);
  assert.deepEqual(calls.at(-1),['officialApiOpen','a']);
  const field=rows[0].querySelector('input');assert.equal(field.type,'password');
  field.value='fake-ui-token';field.dispatchEvent(new window.Event('input'));
  button(rows[0],'验证并保存').click();
  assert.equal(field.value,'');
  await sleep(0);assert.deepEqual(rows.map(state),['令牌可用','未配置']);
  button(rows[0],'重新验证').click();await sleep(0);
  assert.equal(state(rows[0]),'令牌无效或已过期');
  button(rows[0],'仅移除本机令牌').click();await sleep(0);
  assert.equal(state(rows[0]),'未配置');
  field.value='unsent-fixture';for(const fn of callbacks.hidden)fn();assert.equal(field.value,'');
  generation={pending:{id:'fixture-intent',purpose:'计划看板'}};
  callbacks.prepared();await sleep(0);
  assert.equal(state(rows[0]),'待确认生成');assert.equal(state(rows[1]),'未配置');
  assert.equal(button(rows[1],'查看生成请求').hidden,true);
  assert.ok(!calls.some(([op])=>op==='officialApiApprove'));
  button(rows[0],'查看生成请求').click();await sleep(0);
  assert.ok(calls.some(([op,value])=>op==='officialApiApprove'&&value==='fixture-intent'));
  assert.equal(state(rows[0]),'令牌可用');
});

test('built-in login defaults to remembering and clears password on submission',async t=>{
  const dom=new JSDOM(source('rail.html'),{runScripts:'outside-only',url:'https://fixture.invalid/?panel=1'});
  t.after(()=>dom.window.close());
  const {window}=dom,doc=window.document;
  const calls=[],callbacks={};
  window.ResizeObserver=class {observe(){}};
  window.desk={onPanel:fn=>{callbacks.panel=fn;},onHidden(){},onAddress(){},onState(){},async action(op,value){
    calls.push([op,value]);
    if(op==='state')return {id:'a'};
    if(op==='accounts')return [{id:'a',name:'登录计划站',account:''}];
    if(op==='signIn')return {verified:true,remembered:true};
  }};
  window.eval(['ui-kit.js','ui-accounts.js','rail.js'].map(source).join('\n')+'\nfunction locationFocus(){} function draw(model){state=model;}');
  await sleep(0);callbacks.panel('login');await sleep(0);
  const pass=doc.querySelector('#body input[type=password]'),user=doc.querySelector('#body input[type=text]');
  assert.equal(doc.querySelector('#body input[type=checkbox]').checked,true);
  user.value='fixture';pass.value='fake-password';doc.querySelector('#body .primary').click();
  assert.equal(pass.value,'');await sleep(0);
  assert.deepEqual({...calls.find(([op])=>op==='signIn')[1]},{account:'fixture',password:'fake-password',remember:true});
  assert.match(doc.querySelector('#title').textContent,/登录计划站/);
});