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
  let check='unconfigured';
  window.desk={
    onPanel:fn=>{callbacks.panel=fn;},onHidden:fn=>{(callbacks.hidden??=[]).push(fn);},
    onAddress(){},onState(){},
    async action(op,value){
      calls.push([op,value]);
      switch(op){
        case 'state':return {id:'a'};
        case 'accounts':return [{id:'a',name:'示例账号'},{id:'b',name:'另一个账号'}];
        case 'accessIds':return [];
        case 'officialApiInfo':return {configured:false,check:'unconfigured'};
        case 'officialApiOpen':return;
        case 'officialApiSave':assert.deepEqual({...value},{id:'a',token:'fake-ui-token'});check='available';return {configured:true,check,outcome:'saved'};
        case 'officialApiTest':assert.equal(value,'a');check='unauthorized';return {configured:true,check,outcome:check};
        case 'officialApiRemove':assert.equal(value,'a');return {configured:false,check:'unconfigured',outcome:'removed'};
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
  assert.ok([...doc.querySelectorAll('#body > button')].some(button=>button.textContent==='连接'));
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
});