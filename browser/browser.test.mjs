import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {choose,checkUpdates,newer,download} from './updates.mjs';
import {batch,direct,executePreview} from './bridge.mjs';
import {call} from './common.mjs';
import {createRelay} from '../mcp/relay.mjs';
const release=(version,data='release')=>{
  const tag='browser-v'+version,name='MDY-Plan-Browser-'+version+'-win-x64.exe';
  return {tag_name:tag,assets:[{name,browser_download_url:'https://github.com/jiang-dongwei/MDY/releases/download/'+tag+'/'+name,digest:'sha256:'+createHash('sha256').update(data).digest('hex'),size:Buffer.byteLength(data)}],body:'更新说明'};
};
test('only proven pre-write expiration requests a new preview; ambiguous receipts never imply no write',async()=>{
  const preview={previewJobId:'fixture',command:{requestId:'req',steps:[{op:'progress.complete'}]},result:{status:'success',steps:[{data:{permission:{decision:'direct'}}}]}};
  for(const outcome of ['not_executed','unconfirmed']){
    const result=await executePreview({},preview,{approval:'1',invoke:async(_cfg,name)=>name==='xutu_execute'?{jobId:'original',status:'queued'}:{status:'completed',result:{status:'failed',code:'PREVIEW_EXPIRED',outcome}}});
    assert.equal(result.status,outcome);assert.equal(result.jobId,'original');assert.equal(result.code==='PREVIEW_EXPIRED',outcome==='not_executed');
  }
});
test('浏览器使用同一仓库的独立正式发布，跨页、数字版本、回退和限流',async()=>{
  const items=[release('1.0.1'),{...release('10.0.0'),draft:true},{...release('11.0.0'),prerelease:true},{tag_name:'v5.4.0'},{...release('12.0.0'),assets:[]}];
  assert.equal(choose(items,'1.0.0').version,'1.0.1');assert.ok(newer('1.10.0','1.9.9')>0);
  assert.equal(choose(items,'2.0.0'),null);
  const responses=[Array(100).fill({tag_name:'v5.4.0'}),[release('2.0.0')]];
  assert.equal((await checkUpdates('1.0.0',async url=>Response.json(url.endsWith('/latest')?release('1.1.0'):url.endsWith('release.json')?release('1.0.0'):responses.shift()))).version,'2.0.0');
  assert.equal((await checkUpdates('0.9.7',async url=>Response.json(url.endsWith('/latest')?release('0.9.8'):[release('0.9.7')]))).version,'0.9.8');
  assert.equal((await checkUpdates('0.9.7',async url=>url.endsWith('release.json')?Response.json(release('0.9.9')):new Response('',{status:403}))).version,'0.9.9');
  await assert.rejects(checkUpdates('1.0.0',async()=>new Response('',{status:403})),/403/);
});
test('API 限流且旧清单缓存落后时，使用一次新缓存键确认有可安装新版',async()=>{
  const sources=[];
  const candidate=await checkUpdates('0.9.17',async (url,options)=>{
    sources.push(url);
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    assert.ok(!Object.hasOwn(options.headers,'Authorization'));
    const source=new URL(url);
    if(source.hostname==='api.github.com')return new Response('',{status:403});
    assert.equal(source.origin,'https://raw.githubusercontent.com');
    assert.equal(source.pathname,'/jiang-dongwei/MDY/main/browser/distribution/release.json');
    return Response.json(release(source.searchParams.has('mdy-refresh')?'0.9.18':'0.9.17'));
  });
  assert.equal(candidate.version,'0.9.18');
  assert.equal(sources.length,4);
});
test('不完整的发布列表和未发现新版的清单不能证明已是最新版',async()=>{
  for(const manifest of [release('0.9.16'),release('0.9.17'),null]){
    let requests=0;
    await assert.rejects(checkUpdates('0.9.17',async url=>{
      requests++;
      if(url.endsWith('/latest'))return Response.json({tag_name:'v5.4.0'});
      if(url.includes('?per_page='))return new Response('',{status:429});
      return Response.json(manifest);
    }),/暂时无法确认.*HTTP 429/);
    assert.equal(requests,4);
  }
  let requests=0;
  assert.equal(await checkUpdates('0.9.17',async url=>{
    requests++;
    if(url.includes('?per_page='))return Response.json([release('0.9.17')]);
    return new Response('',{status:403});
  }),null);
  assert.equal(requests,3);
});
test('安装包的大小、发布位置和 SHA-256 同时匹配',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'mdy-update-'));
  const item=choose([release('1.0.1')],'1.0.0');
  await assert.rejects(download(item,dir,async()=>new Response('invalid')),/校验/);
  await assert.rejects(download(item,dir,async()=>new Response('oversize')),/长度/);
  assert.deepEqual(await readdir(dir),[]);
  assert.equal(await readFile(await download(item,dir,async()=>new Response('release')),'utf8'),'release');
  const hostile=release('2.0.0');hostile.assets[0].browser_download_url='https://example.com/app.exe';
  assert.equal(choose([hostile],'1.0.0'),null);
});
const pv=(id,review=false)=>({previewJobId:id,command:{steps:[{op:'records.linkNode',params:{before:{nodeSelectionNeedsReview:review}}}]},result:{status:'success',steps:[{data:{expectedStatus:review?'待审核':'已保存'}}]}});
test('仅明确直接保存的操作可进入默认批处理',()=>{
  assert.equal(direct(pv('x')),true);assert.equal(direct(pv('x',true)),false);assert.equal(direct({}),false);
  const noFlag=pv('x');delete noFlag.command.steps[0].params.before.nodeSelectionNeedsReview;assert.equal(direct(noFlag),false);
  const review=pv('x');review.command.steps[0].op='review.approve';assert.equal(direct(review),false);
});
test('批量预览逐条收回执，跳过送审；中断后保留未处理编号',async()=>{
  const clientToken='1'.repeat(64),bridgeToken='2'.repeat(64);
  const {server,jobs}=createRelay({clientToken,bridgeToken});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const cfg={url:'http://127.0.0.1:'+server.address().port,clientToken};
  const headers={Authorization:'Bearer '+bridgeToken,'X-Xutu-Bridge-Id':'fixture-peer','X-Xutu-Bridge-Protocol':'2','X-Xutu-Extension-Version':'5.4.0'};
  const next=async()=>await (await fetch(cfg.url+'/bridge/next',{headers})).json();
  await next();
  for(const [id,review] of [['a',false],['b',true],['c',false]])jobs.set(id,{id,status:'completed',kind:'preview',result:pv(id,review),createdAt:Date.now()});
  let activity=false;const timer=setInterval(async()=>{if(activity)return;activity=true;try{const j=await next();if(j)await fetch(cfg.url+'/bridge/result',{method:'POST',headers,body:JSON.stringify({id:j.id,result:{status:'success',steps:[{status:'success',serverVerified:true}]}})});}finally{activity=false;}},30);
  try{
    const res=await batch(cfg,{previewJobIds:['a','b','missing','c'],approval:'确认这次预览'});
    assert.deepEqual(res.results.map(x=>x.status),['success','skipped','interrupted']);
    assert.deepEqual(res.unprocessed,['c']);
  }finally{clearInterval(timer);while(activity)await new Promise(resolve=>setTimeout(resolve,5));await new Promise(resolve=>server.close(resolve));}
});

test('写入回执区分申请、已生效以及结果未知',async()=>{
  const {writeStatus}=await import('./bridge.mjs');
  const result=(step)=>({status:'success',steps:[step]});
  assert.equal(writeStatus({status:'success'}),'unconfirmed');
  assert.equal(writeStatus(result({status:'success',serverVerified:false})),'unconfirmed');
  assert.equal(writeStatus(result({status:'success',serverVerified:true,data:{status:'pending'}})),'pending');
  assert.equal(writeStatus(result({status:'success',serverVerified:true,data:{status:'linked'}})),'success');
  assert.equal(writeStatus({status:'failed',code:'PREVIEW_EXPIRED',outcome:'not_executed'}),'not_executed');
  assert.equal(writeStatus({status:'failed',steps:[{outcome:'not_executed',code:'VERSION_CONFLICT'}]}),'not_executed');
});

test('deadline retains original jobId; a late receipt is read without another write',async()=>{
  const clientToken='a'.repeat(64),bridgeToken='b'.repeat(64);
  const {server,jobs}=createRelay({clientToken,bridgeToken});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const cfg={url:'http://127.0.0.1:'+server.address().port,clientToken};
    const headers={Authorization:'Bearer '+bridgeToken,'X-Xutu-Bridge-Id':'fixture-peer','X-Xutu-Bridge-Protocol':'2','X-Xutu-Extension-Version':'5.4.0'};
    const next=async()=>await (await fetch(cfg.url+'/bridge/next',{headers})).json();
    await next();
    const preview=pv('p');preview.command.requestId='original';
    jobs.set('p',{id:'p',status:'completed',kind:'preview',result:preview,createdAt:Date.now()});
    let dispatched;
    const invoke=async(...args)=>{const r=await call(...args);if(args[1]==='xutu_execute')dispatched=await next();return r;};
    const early=await executePreview(cfg,preview,{approval:'1',deadline:Date.now()+650,invoke});
    assert.equal(early.status,'dispatched');assert.equal(early.jobId,dispatched.id);assert.equal(early.requestId,'original');
    assert.equal(dispatched.approval,'1');
    await fetch(cfg.url+'/bridge/result',{method:'POST',headers,body:JSON.stringify({id:early.jobId,result:{status:'success',steps:[{status:'success',serverVerified:true}]}})});
    const late=await call(cfg,'xutu_result',{jobId:early.jobId});assert.equal(late.status,'completed');
    assert.equal(late.result.steps[0].serverVerified,true);
    assert.equal(await next(),null);assert.equal([...jobs.values()].filter(j=>j.kind==='execute').length,1);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
