import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';

const fixture=mkdtempSync(path.join(tmpdir(),'mdy-preference-'));
process.env.MDY_BROWSER_HOME=fixture;
const {defaultPreference,readPreferences,savePreferences}=await import('./modules/preferences.mjs');
const {dispatch}=await import('./modules/service.mjs');
const {settings}=await import('./common.mjs');
const {checkUpdates}=await import('./updates.mjs');
const file=path.join(fixture,'personal-preferences.json');
const legacy=path.join(fixture,'preferences.json');
const scoped=path.join(fixture,'preferences',...settings.repository.split('/'));
const scopedFile=path.join(scoped,'state.json'),auth=path.join(scoped,'auth.json');
const put=(name,value)=>writeFileSync(name,JSON.stringify(value),'utf8');
const get=name=>JSON.parse(readFileSync(name,'utf8'));
const read=()=>dispatch(null,'mdy_preferences',{action:'read'});
const propose=(text,revision,share)=>dispatch(null,'mdy_preferences',{action:'propose',text,revision,share});
const confirm=(proposalId,approval='1',share)=>dispatch(null,'mdy_preferences',{action:'confirm',proposalId,approval,share});
const local=(text,revision)=>({text,revision,destination:'仅本机',templatePlanURL:'https://plan.fpgabbs.cn/?plan=00162'});

test('template URL defaults when absent, supports custom and preserves an explicit clear',async()=>{
  const original=await readPreferences();
  assert.equal(original.templatePlanURL,'https://plan.fpgabbs.cn/?plan=00162');
  const tool=()=>dispatch(null,'mdy_template_plan',{action:'url'});
  assert.deepEqual(await tool(),{outcome:'ok',url:original.templatePlanURL});
  const custom=await savePreferences({...original,templatePlanURL:'https://plan.fpgabbs.cn/?plan=00001'});
  assert.equal((await read()).templatePlanURL,'https://plan.fpgabbs.cn/?plan=00001');
  await assert.rejects(savePreferences({...custom,templatePlanURL:'https://example.invalid/?plan=00001'}));
  await savePreferences({...custom,templatePlanURL:''});assert.equal((await read()).templatePlanURL,'');
  assert.deepEqual(await tool(),{outcome:'not_configured'});
});
const oldText='  请保留数字回复\n这是旧偏好。  ';
const oldDraft={id:'prior-preview',text:'等待确认的草稿',revision:7,expires:Date.now()+300000,share:true};
const pending={text:oldText,revision:7,share:true,sync:'等待同步',repository:settings.repository,key:'old-key',issue:42,lease:'old-lease',until:1,draft:oldDraft};
const uiCode=readFileSync(new URL('./desktop/ui-preferences.js',import.meta.url),'utf8');
const kitCode=readFileSync(new URL('./desktop/ui-kit.js',import.meta.url),'utf8');

test.beforeEach(()=>{
  for(const name of [file,legacy,scopedFile,auth])rmSync(name,{force:true});
  mkdirSync(scoped,{recursive:true});
});
test.after(()=>rmSync(fixture,{recursive:true,force:true}));

test('新安装保留默认数字回复，读取时不会创建待同步记录',async()=>{
  assert.match(defaultPreference,/回复 1/);
  assert.deepEqual(await read(),local(defaultPreference,0));
  assert.equal(existsSync(file),false);
});

test('预存公开待同步的偏好和草稿迁移后保持原文，MCP 保存仅本机',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected network');});
  put(file,pending);put(auth,{sealed:'opaque-fixture'});
  const credentials=readFileSync(auth);
  assert.deepEqual(await read(),local(oldText,7));
  assert.deepEqual(get(file),{...pending,share:false,sync:'仅本机',draft:{...oldDraft,share:false}});
  assert.match((await dispatch(null,'mdy_preferences',{action:'read',share:true})).notice,/已忽略.*不会上传/);
  await assert.rejects(confirm(oldDraft.id,'保存并同步'),/数字确认/);
  assert.match((await confirm(oldDraft.id,'1',true)).notice,/已忽略.*不会上传/);
  assert.deepEqual(await read(),local(oldDraft.text,8));
  await assert.rejects(confirm(oldDraft.id),/有效预览/);
  await assert.rejects(propose('过期编辑',7),/偏好已变化/);
  await assert.rejects(propose('password: fixture',8),/凭据/);
  await assert.rejects(propose(' ',8),/至少一条/);
  const previous=await propose('上一个草稿',8);
  const preview=await propose('本机新偏好',8,true);
  assert.equal(preview.destination,'仅本机');
  assert.match(preview.notice,/已忽略.*不会上传/);
  assert.match(preview.menu,/1 .*保存.*本机；2 跳过/);
  assert.equal(Object.hasOwn(get(file).draft,'share'),false);
  await assert.rejects(confirm(previous.proposalId),/有效预览/);
  await assert.rejects(confirm(preview.proposalId,'2'),/数字确认/);
  assert.deepEqual(await read(),local(oldDraft.text,8));
  assert.deepEqual(await confirm(preview.proposalId),{saved:true,revision:9,destination:'仅本机',notice:'个人偏好仅保存在本机，不会上传。'});
  assert.deepEqual(await read(),local(preview.text,9));
  assert.equal(get(file).issue,42);
  assert.deepEqual(readFileSync(auth),credentials);
  assert.equal(fetch.mock.callCount(),0);
});

test('旧目录优先级、空文本、合法 revision 和有效草稿原样迁移',async()=>{
  const original={text:'',revision:2,key:'old',sync:'等待同步',issue:5};
  const scopedRecord={text:oldText,revision:7,draft:oldDraft,share:true};
  put(legacy,original);put(scopedFile,scopedRecord);
  assert.deepEqual(await read(),local(oldText,7));
  assert.deepEqual(get(file).draft,{...oldDraft,share:false});
  assert.deepEqual(get(scopedFile),scopedRecord);
  assert.deepEqual(get(legacy),original);
  rmSync(scopedFile);rmSync(file);
  assert.deepEqual(await read(),local('',2));
  assert.deepEqual(get(file),{...original,share:false,sync:'仅本机',repository:settings.repository});
  assert.deepEqual(get(legacy),original);
});

test('跨仓库旧记录保留原文和 revision；过期草稿不能确认',async()=>{
  const draft={...oldDraft,expires:Date.now()-1};
  put(file,{...pending,repository:'old/repository',draft});
  assert.deepEqual(await read(),local(oldText,7));
  assert.equal(get(file).repository,'old/repository');
  await assert.rejects(confirm(draft.id),/有效预览/);
  put(file,{text:oldText,revision:-1});
  assert.deepEqual(await read(),local(oldText,0));
  put(file,{text:oldText,revision:Number.MAX_SAFE_INTEGER});
  assert.deepEqual(await read(),local(oldText,Number.MAX_SAFE_INTEGER));
  await assert.rejects(savePreferences({text:'不覆盖合法的最高版本号',revision:Number.MAX_SAFE_INTEGER}),/上限/);
});

test('并发迁移和本机编辑用同一把锁，过期窗口不会覆盖新文本',async()=>{
  put(file,pending);
  const first=savePreferences({text:'第一个窗口',revision:7});
  const [saved,migrated,stale]=await Promise.allSettled([first,readPreferences(),savePreferences({text:'第二个窗口',revision:7})]);
  assert.equal(saved.status,'fulfilled');
  assert.deepEqual(migrated.value,local('第一个窗口',8));
  assert.equal(stale.status,'rejected');
  assert.match(stale.reason.message,/偏好已变化/);
  assert.deepEqual(await read(),local('第一个窗口',8));
  assert.equal(existsSync(file+'.lock'),false);
});

test('真实偏好卡保留草稿、处理版本冲突，保存与版本检查相互独立',async t=>{
  put(file,pending);
  const release={tag_name:settings.tagPrefix+'99.0.0',assets:[{name:settings.assetPrefix+'99.0.0-win-x64.exe',size:1,digest:'sha256:'+'a'.repeat(64),browser_download_url:`https://github.com/${settings.repository}/releases/download/${settings.tagPrefix}99.0.0/${settings.assetPrefix}99.0.0-win-x64.exe`}]};
  const fetch=t.mock.method(globalThis,'fetch',async(address,options)=>{
    const {pathname}=new URL(address);
    assert.equal(options?.headers?.Authorization,undefined);
    assert.match(pathname,/\/releases(?:\/latest)?$|\/browser\/distribution\/release\.json$/);
    return Response.json(pathname.endsWith('/releases')?[release]:release);
  });
  const {window}=new JSDOM('<div id="body"></div><div id="message"></div>',{url:'https://fixture.invalid/?panel=1',runScripts:'outside-only'});
  t.after(()=>window.close());
  const calls=[];
  window.desk={action:(op,value)=>{
    calls.push(op);
    if(op==='prefsRead')return readPreferences();
    if(op==='prefsSave'){assert.deepEqual(Object.keys(value).sort(),['revision','templatePlanURL','text']);return savePreferences(value);}
    throw Error('Unexpected IPC '+op);
  }};
  const card=window.eval(kitCode+'\n'+uiCode+`
    async function show(key){section=key;$('body').replaceChildren();status('');await cards.get(key)?.();}
    ({show});`);
  const body=window.document.querySelector('#body'),message=window.document.querySelector('#message');
  const editor=()=>body.querySelector('textarea');
  const edit=text=>{editor().value=text;editor().dispatchEvent(new window.Event('input'));};
  const click=label=>[...body.querySelectorAll('button')].find(b=>b.textContent===label).onclick();
  await card.show('preferences');
  assert.equal(editor().value,oldText);
  assert.equal(body.querySelector('input[type=url]').value,'https://plan.fpgabbs.cn/?plan=00162');
  assert.match(body.textContent,/仅保存在本机，不会上传/);
  assert.doesNotMatch(body.textContent,/GitHub|同步|令牌|公开位置/);
  edit('未提交的界面草稿');await card.show('other');await card.show('preferences');
  assert.equal(editor().value,'未提交的界面草稿');
  await confirm(oldDraft.id);
  await card.show('preferences');
  await click('保存个人偏好');
  assert.match(message.textContent,/偏好已变化/);
  await click('载入已保存版本');
  assert.equal(editor().value,oldDraft.text);
  edit('从偏好卡保存');await click('保存个人偏好');
  assert.equal(message.textContent,'已保存到本机');
  assert.deepEqual(await read(),local('从偏好卡保存',9));
  assert.equal(get(file).share,false);
  assert.equal(fetch.mock.callCount(),0);
  assert.deepEqual([...new Set(calls)],['prefsRead','prefsSave']);
  assert.equal((await checkUpdates()).version,'99.0.0');
  assert.equal(fetch.mock.callCount(),3);
});

test('MCP stdio 实际列出本机契约并兼容旧调用，不允许任何网络',()=>{
  put(file,pending);
  const q=(id,method,params)=>({jsonrpc:'2.0',id,method,params});
  const input=[q(1,'initialize'),q(2,'tools/list'),q(3,'tools/call',{name:'mdy_preferences',arguments:{action:'read',share:true}}),
    q(4,'tools/call',{name:'mdy_preferences',arguments:{action:'confirm',proposalId:oldDraft.id,approval:'1',share:true}}),
    q(5,'tools/call',{name:'mdy_workflow',arguments:{topic:'accounts'}}),
    q(6,'tools/call',{name:'mdy_workflow',arguments:{topic:'overview'}})];
  const service=new URL('./modules/service.mjs',import.meta.url);
  const result=spawnSync(process.execPath,['--input-type=module','--eval',`
    globalThis.fetch=async()=>{console.error('Unexpected network');process.exit(19);};
    await (await import(${JSON.stringify(service.href)})).serve('workspace');`],{
    cwd:path.dirname(fileURLToPath(import.meta.url)),env:process.env,encoding:'utf8',timeout:10000,input:input.map(x=>JSON.stringify(x)).join('\n')+'\n'
  });
  assert.equal(result.status,0,result.stderr);
  const [init,list,readback,saveback,accountRules,overview]=result.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line).result);
  assert.match(init.instructions,/这是旧偏好/);
  assert.match(init.instructions,/操作结果、失败与待审核状态直接在当前对话说明/);
  for(const rules of [init.instructions,JSON.parse(accountRules.content[0].text).join(' '),JSON.parse(overview.content[0].text).accounts.join(' ')]){
    assert.match(rules,/官网核验的登录身份.*账号授权范围.*具体对象与操作的权限/);
    assert.match(rules,/保存登录不等于委托/);
    assert.match(rules,/无需用户输入账号名或 accountId.*唯一获授权并经官网核验.*只问一次/);
    assert.match(rules,/已明确选定账号.*身份、连接范围和操作权限均符合.*不另问「是否已获授权」/);
    assert.match(rules,/只读操作无需另外确认.*写入按现有流程预览并确认一次/);
    assert.match(rules,/权限拒绝或未知时停下.*不自动换号/);
    assert.match(rules,/待审只查原申请/);
  }
  assert.match(JSON.parse(overview.content[0].text).precedence,/不改变账号、确认或权限边界/);
  assert.doesNotMatch(init.instructions,/(?:上传|提交|发送).{0,8}(?:回报|汇报|复盘)/u);
  const tool=list.tools.find(t=>t.name==='mdy_preferences');
  assert.match(tool.description,/不会上传/);
  assert.equal(tool.inputSchema.properties.share.deprecated,true);
  for(const row of [readback,saveback])assert.match(JSON.parse(row.content[0].text).notice,/已忽略.*不会上传/);
  assert.equal(get(file).text,oldDraft.text);
  assert.equal(get(file).share,false);
});