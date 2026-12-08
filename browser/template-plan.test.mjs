import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {projectTemplateDOM,templateReader} from './desktop/template-plan.mjs';
import {defaultTemplateURL,templateURL} from './modules/template-url.mjs';

test('canonical links allow display IDs and UUIDs only, and blank disables',()=>{
  assert.equal(templateURL(defaultTemplateURL),defaultTemplateURL);
  assert.equal(templateURL(' '),'');
  for(const url of ['http://plan.fpgabbs.cn/?plan=00162','https://plan.fpgabbs.cn.evil.invalid/?plan=00162','https://plan.fpgabbs.cn/?plan=00162&token=test','https://plan.fpgabbs.cn/?plan=00162#x','https://name@plan.fpgabbs.cn/?plan=00162'])assert.throws(()=>templateURL(url));
});

test('passive DOM projection omits forms, scripts, URLs, attributes and unrelated regions',()=>{
  const {window}=new JSDOM('',{runScripts:'outside-only'});
  try{
    const clean=window.eval('('+projectTemplateDOM.toString()+')');
    const output=clean('<h1 id="title" data-token="private">模板</h1><section id="nodeList"><p>样例</p><form><input value="pass">private</form><script>private</script><a href="https://bad.invalid">https://bad.invalid</a></section><div>unrelated</div>');
    assert.equal(output.dom,'<h1>模板</h1><section><p>样例</p>[redacted]</section>');
    assert.equal(clean('<div id="nodeList">'+ 'a'.repeat(25000)+'</div>').truncated,true);
  }finally{window.close();}
});

test('template requests require the exact authorized account, visible plan and unchanged session',async()=>{
  const accountId='000000000001',other='000000000002',calls=[],planId='abcd1234-1234-1234-1234-123456789abc';
  let url=defaultTemplateURL,visible=true,generation=0,signedIn=true,change=false,redirect=false;
  const run=templateReader({accountId,allowed:()=>true,preferences:async()=>({templatePlanURL:url}),identity:{generation:()=>generation,async requireVerified(){if(!signedIn)throw Error();return {username:'fixture'};}},
    async request(uri,options){calls.push(uri);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
      if(uri.endsWith('/api/plans')||uri.endsWith('/'+planId)){
        const r=Response.json(uri.endsWith('/api/plans')?(visible?[{displayId:'00162',id:planId}]:[]):{id:planId,current:{title:'示例',nodes:[{id:'1',name:'起点',password:'do-not-copy'}],edges:[{from:'1',to:'2'}]}});
        Object.defineProperty(r,'url',{value:uri});return r;
      }
      const r=new Response('<h1>fixture</h1>',{headers:{'Content-Type':'text/html'}});Object.defineProperty(r,'url',{value:redirect?'https://offsite.invalid/':uri});return r;
    },async project(){if(change)generation++;return {dom:'<h1>fixture</h1>'};}});
  const ask=id=>run({accountId:id},new AbortController().signal);
  assert.equal((await ask(other)).outcome,'access_denied');assert.equal(calls.length,0);
  url='';assert.equal((await ask(accountId)).outcome,'not_configured');url=defaultTemplateURL;
  signedIn=false;assert.equal((await ask(accountId)).outcome,'not_logged_in');signedIn=true;
  visible=false;assert.equal((await ask(accountId)).outcome,'access_denied');assert.equal(calls.length,1);
  visible=true;redirect=true;assert.equal((await ask(accountId)).outcome,'unavailable');redirect=false;
  change=true;assert.equal((await ask(accountId)).outcome,'access_denied');change=false;
  const result=await ask(accountId);assert.equal(result.snapshot,'passive_html');
  assert.deepEqual(result.graph,{title:'示例',nodes:[{id:'1',name:'起点'}],edges:[{from:'1',to:'2'}],truncated:false});
});