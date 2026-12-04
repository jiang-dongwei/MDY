import test from 'node:test';
import assert from 'node:assert/strict';
import {domains,domainRequest} from './modules/domains.mjs';
import {multi} from './modules/multi.mjs';
import {address,highlights} from './desktop/navigation.mjs';
import {choose} from './updates.mjs';
import {settings} from './common.mjs';
test('address bar supports ordinary sites, prevents privileged navigation, and summarizes three release notes',()=>{
 assert.equal(address('example.org/path'),'https://example.org/path');assert.equal(address('http://localhost:5234'),'http://localhost:5234/');
 for(const url of ['javascript:alert(1)','file:///C:/','https://user:pass@example.com'])assert.throws(()=>address(url));
 assert.deepEqual(highlights('# 新版\n- 甲\n- 乙\n- 丙\n- 丁'),['甲','乙','丙']);
});
test('component asset matching both runtimes wins over the full package',()=>{
 const version='2.0.0',tag='browser-v'+version;
 const names=['MDY-Plan-Browser-'+version+'-win-x64.exe','MDY-Components-'+version+'-electron-'+settings.electronVersion+'-node-'+settings.nodeSha256.slice(0,12)+'-win-x64.exe'];
 const assets=names.map(name=>({name,size:2,digest:'sha256:'+'a'.repeat(64),browser_download_url:'https://github.com/'+settings.repository+'/releases/download/'+tag+'/'+name}));
 assert.equal(choose([{tag_name:tag,assets}],'1.0.0').name,names[1]);
});
test('domain tools use the underlying read or preview policy and expose param schemas',()=>{
 const plan=domains.find(t=>t.name==='mdy_plan');assert.equal(domainRequest(plan,{op:'plan.list'}).wire,'xutu_read');
 assert.equal(domainRequest(plan,{op:'plan.update'}).wire,'xutu_preview');
 assert.ok(domainRequest(plan,{op:'plan.create',schema:true}).schema);assert.throws(()=>domainRequest(plan,{op:'node.create'}));
});
test('multi-account writes resolve every target before any writes, bind previews, stop after unknown outcomes',async()=>{
 const accepted=new Set(['a','b']);const resolve=id=>{if(!accepted.has(id))throw Error('scope');return id;};
 const calls=[];const exec=async(id,{previewJobIds})=>{calls.push([id,previewJobIds[0]]);return {results:[{status:id==='a'?'success':'interrupted'}]};};
 const items=[{accountId:'a',previewJobId:'one'},{accountId:'b',previewJobId:'two'},{accountId:'a',previewJobId:'three'}];
 await assert.rejects(multi({items:[items[0],{...items[1],accountId:'x'}],approval:'本次确认'},resolve,exec));assert.deepEqual(calls,[]);
 const result=await multi({items,approval:'本次确认'},resolve,exec);assert.deepEqual(calls,[['a','one'],['b','two']]);assert.deepEqual(result.unprocessed,[items[2]]);
});
