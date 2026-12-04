import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import {automaticFeedback} from './modules/auto-feedback.mjs';
import {feedbackRequest,manualFeedback} from './modules/feedback.mjs';
import {destination,issueStore} from './modules/issue-delivery.mjs';
import {issueClient} from './desktop/github.mjs';

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-feedback-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return issueStore(path.join(dir,'state.json'));
}
function github(){
  const rows=[],posts=[];
  let missing=false,ambiguous=false,lookupFails=false,searchRows=[];
  const connect=async()=>{
    if(missing)throw Object.assign(Error('safe'),{code:'GITHUB_AUTH_REQUIRED'});
    return api;
  };
  const api=async(method,route,value)=>{
    if(route==='/user')return {login:'fake'};
    if(method==='POST'){
      assert.equal(route,'/repos/jiang-dongwei/MDY/issues');
      posts.push(value);const number=rows.length+1,row={...value,number,html_url:destination+'/'+number};rows.push(row);
      if(ambiguous)throw Error('connection lost after write');
      return row;
    }
    if(lookupFails)throw Error('not available');
    if(route.startsWith('/search/issues?'))return {incomplete_results:false,items:searchRows,total_count:searchRows.length};
    if(route.includes('?'))return rows;
    return rows[Number(route.split('/').at(-1))-1];
  };
  return {connect,api,posts,rows,set missing(value){missing=value;},set ambiguous(value){ambiguous=value;},set lookupFails(value){lookupFails=value;},set searchRows(value){searchRows=value;}};
}

const manualArgs={action:'prepare',title:'侧栏显示建议',body:'建议增加键盘快捷键。'};
test('manual feedback previews verbatim, binds scope and confirmation, verifies and deduplicates',async t=>{
  const store=fixture(t),gh=github(),manual=manualFeedback({store,connect:gh.connect});
  const request=(args,scope='mcp:workspace')=>feedbackRequest(scope,args,manual);
  const draft=await request(manualArgs);
  assert.equal(draft.destination,destination);assert.equal(draft.title,manualArgs.title);assert.ok(draft.body.startsWith(manualArgs.body));
  const submit={action:'submit',approval:'1',draftId:draft.draftId};
  await assert.rejects(request({...submit,approval:'maybe'}),/明确确认/);
  await assert.rejects(request(submit,'desktop:x'),/未找到/);
  await assert.rejects(request({...submit,body:'mutate'}),/多余/);
  await assert.rejects(request({...manualArgs,body:'bridge_token: fake-localsecret'}),/凭据/);
  await assert.rejects(request({action:'enable'}),/未知/);
  assert.equal(gh.posts.length,0);
  const writes=await Promise.all([request(submit),request(submit)]);
  assert.ok(writes.some(r=>r.status==='published'));
  assert.deepEqual(gh.posts,[{title:draft.title,body:draft.body}]);
  assert.equal((await request(submit)).url,destination+'/1');
  assert.equal((await request(manualArgs)).status,'published');
  assert.ok(!JSON.stringify(store.load()).includes(manualArgs.body));
});

test('ambiguous manual POST reconciles without replay; no-auth fallback uses a blank form, not success',async t=>{
  const store=fixture(t),gh=github(),manual=manualFeedback({store,connect:gh.connect,publicRead:gh.api});
  const draft=await manual.prepare(manualArgs,'scope');gh.ambiguous=true;
  assert.equal((await manual.submit(draft.draftId,'1','scope')).status,'unknown');
  assert.equal((await manual.submit(draft.draftId,'1','scope')).status,'unknown');
  assert.equal((await manual.check(draft.draftId,'scope')).status,'published');
  const other=await manual.prepare({...manualArgs,title:'Other'},'scope');gh.missing=true;
  const form=await manual.submit(other.draftId,'1','scope');
  const url=new URL(form.editableFormUrl);
  assert.equal(form.status,'form_ready');assert.equal(url.pathname,'/jiang-dongwei/MDY/issues/new');
  assert.equal(url.search,'');assert.equal(url.hash,'');assert.doesNotMatch(form.editableFormUrl,/title|body/);
  assert.equal(gh.posts.length,1);
  gh.rows.push({number:2,html_url:destination+'/2',title:other.title,body:other.body});
  assert.equal((await manual.check(other.draftId,'scope')).status,'published');
});

test('issue token authorization never probes the preference synchronization token',async t=>{
  const checked=[];
  t.mock.method(fs,'existsSync',file=>{checked.push(file);return false;});
  await assert.rejects(issueClient('token'),{code:'GITHUB_AUTH_REQUIRED'});
  assert.equal(checked.length,1);
  assert.match(checked[0],/[\\/]feedback[\\/]jiang-dongwei[\\/]MDY[\\/]auth\.json$/);
});

function receipts(i,{failure=false,op='plan.update',noChange=false,code='SERVER_NOT_CONFIRMED'}={}){
  const id='preview-'+i,verb='step-'+i,requestId='fake-private-request-'+i,status=failure?'failed':'success';
  return [{kind:'execute',status:'completed',previewJobId:id,result:{protocol:'xutu.result/v1',requestId,status,steps:[{id:verb,status,serverVerified:!failure,noChange,code,message:'private-company-data',targetId:'PRJ-0123',data:{token:'private-token',dom:'private-dom',user:'private-account'}}]}},
    {kind:'preview',id,status:'completed',result:{previewJobId:id},command:{requestId,steps:[{id:verb,op,params:{title:'private-project'}}]}}];
}
async function window(auto,prefix,op='plan.update',size=10){
  for(let i=0;i<size;i++)await auto.record(...receipts(prefix+i,{failure:i<2,op}));
}

test('auto defaults enabled but dormant before authorization; only completed operations and reproducible signals count',async t=>{
  const store=fixture(t),gh=github(),clock=()=>2000000000000;
  const auto=automaticFeedback({store,connect:gh.connect,now:clock});
  assert.equal(auto.status().enabled,true);assert.equal(auto.status().status,'auth_required');
  await window(auto,'first','plan.update',9);
  const [duplicate,preview]=receipts('first0',{failure:true});
  await auto.record(duplicate,preview);
  await auto.record({...duplicate,kind:'read'},preview);
  await auto.record(...receipts('read',{op:'plan.get'}));
  await auto.record(...receipts('noop',{noChange:true}));
  await auto.record(...receipts('not-bug',{failure:true,code:'PERMISSION_DENIED'}));
  assert.equal(auto.status().completed,9);
  await auto.flush();assert.equal(gh.posts.length,0);
  await auto.configure({authorization:'token'});
  await auto.flush();assert.equal(gh.posts.length,0);
  await auto.record(...receipts('tenth'));
  assert.equal((await auto.flush()).lastReport.status,'published');
  assert.equal(gh.posts.length,1);assert.match(gh.posts[0].body,/plan[\s\S]*readback-mismatch/);
  assert.doesNotMatch(JSON.stringify(gh.posts),/private|PRJ|token|fake-private/);
  assert.doesNotMatch(JSON.stringify(store.load()),/private|PRJ/);
  await auto.configure({enabled:false});
  const restarted=automaticFeedback({store,connect:gh.connect,now:clock});
  await window(restarted,'restart','records.submit');await restarted.flush();
  assert.equal(restarted.status().enabled,false);assert.equal(restarted.status().completed,0);assert.equal(gh.posts.length,1);
});

test('no auto issue without a repeated signal or required authorization, and existing GitHub issue is reused',async t=>{
  const store=fixture(t),gh=github(),auto=automaticFeedback({store,connect:gh.connect});
  await auto.configure({authorization:'cli'});gh.missing=true;
  await window(auto,'candidate');assert.equal((await auto.flush()).status,'auth_required');assert.equal(gh.posts.length,0);
  gh.missing=false;await auto.configure({authorization:'cli'});
  await auto.flush();assert.equal(gh.posts.length,1);
  const otherStore=fixture(t),fresh=automaticFeedback({store:otherStore,connect:gh.connect});
  await fresh.configure({authorization:'token'});
  for(let i=0;i<10;i++)await fresh.record(...receipts('healthy'+i));
  await fresh.flush();assert.equal(gh.posts.length,1);
  gh.searchRows=[...gh.rows];gh.rows.length=0;
  await fresh.record(...receipts('one',{failure:true}));await fresh.flush();assert.equal(gh.posts.length,1);
  await fresh.record(...receipts('two',{failure:true}));assert.equal((await fresh.flush()).lastReport.status,'published');assert.equal(gh.posts.length,1);
});

test('automatic writes require successful lookup, wait 24 hours, and never replay an ambiguous POST',async t=>{
  const store=fixture(t),gh=github();let now=2000000000000;
  const auto=automaticFeedback({store,connect:gh.connect,now:()=>now});
  await auto.configure({authorization:'token'});
  await window(auto,'first');gh.lookupFails=true;
  assert.equal((await auto.flush()).status,'lookup_failed');assert.equal(gh.posts.length,0);
  gh.lookupFails=false;gh.ambiguous=true;now+=300001;
  assert.equal((await auto.flush()).lastReport.status,'unknown');assert.equal(gh.posts.length,1);
  now+=300001;await window(auto,'next','records.submit');
  assert.equal((await auto.flush()).lastReport.status,'published');assert.equal(gh.posts.length,1);
  now+=300001;await auto.flush();assert.equal(gh.posts.length,1);
  gh.ambiguous=false;now+=86400001;
  await window(auto,'same');await auto.flush();assert.equal(gh.posts.length,2);
  assert.match(gh.posts[1].title,/records/);
});

test('disable during a remote lookup cancels the pending auto POST, including on/off races',async t=>{
  const store=fixture(t),gh=github();let pending,done;
  const waiting=new Promise(resolve=>pending=resolve);
  const api=async(...args)=>{
    if(args[1].startsWith('/search/issues?'))await new Promise(resolve=>{done=resolve;pending();});
    return gh.api(...args);
  };
  const auto=automaticFeedback({store,connect:async()=>api});
  await auto.configure({authorization:'token'});await window(auto,'first');
  const running=auto.flush();await waiting;
  await auto.configure({enabled:false});await auto.configure({enabled:true});done();
  await running;assert.equal(gh.posts.length,0);assert.equal(auto.status().completed,0);
});

test('sidebar feedback starts blank, previews literal text, then explicitly submits',async t=>{
  const file=name=>fs.readFileSync(new URL('./desktop/'+name,import.meta.url),'utf8');
  const dom=new JSDOM(file('rail.html'),{url:'https://local.invalid/?panel=1',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom,doc=window.document,calls=[];
  const html='<img src=x onerror=alert(1)>';
  const id='8b6e5ead-fcd2-4bdc-9da2-d1588d9613d0';
  window.desk={action:async(op,args)=>{
    calls.push([op,args]);
    if(op==='feedback'&&args.action==='status')return {status:'auth_required',enabled:true,cadence:10};
    if(op==='feedback'&&args.action==='prepare')return {...args,status:'prepared',draftId:id,destination};
    if(op==='feedback'&&args.action==='submit')return {status:'form_ready',draftId:id,editableForm:true};
    throw Error('unexpected action');
  }};
  const button=text=>[...doc.querySelectorAll('#body button')].find(b=>b.textContent===text);
  const idle=()=>new Promise(resolve=>setImmediate(resolve));
  window.eval(file('ui-kit.js')+'\n'+file('ui-feedback.js')+'\nsection="feedback"; cards.get("feedback")();');
  await idle();
  const rail=doc.querySelector('[data-op=feedback]');
  assert.equal(rail.lastChild.textContent,'反馈');assert.equal(rail.firstChild.getAttribute('aria-hidden'),'true');
  assert.match(doc.querySelector('#body').textContent,/待授权：不会自动发帖/);
  button('填写手动反馈').click();
  const title=doc.querySelector('#body input'),body=doc.querySelector('#body textarea');
  assert.equal(title.value,'');assert.equal(body.value,'');
  title.value='example';body.value=html;button('预览公开反馈').click();await idle();
  assert.equal(doc.querySelector('#body pre').textContent,html);assert.equal(doc.querySelector('#body img'),null);
  assert.match(doc.querySelector('#body').textContent,/公开.*github\.com\/jiang-dongwei\/MDY\/issues/);
  assert.deepEqual(calls.map(([,a])=>a.action),['status','prepare']);
  button('确认公开发布').click();await idle();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))),['feedback',{action:'submit',draftId:id,approval:'确认公开发布'}]);
  assert.ok(button('打开 GitHub 空白 Issue 表单'));
  assert.equal(doc.querySelector('#body textarea').value,html);
});