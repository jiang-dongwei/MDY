import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ruleStore,defaultRules} from './modules/rules.mjs';
import {connectionPrompt} from './modules/connection-prompt.mjs';
import {clientConfig} from './client-setup.mjs';

test('shared rules persist, replace seeded defaults, reject stale saves and preserve preferences',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-rules-fixture-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const mine=ruleStore(dir),other=ruleStore(dir),pref=path.join(dir,'personal-preferences.json');
 fs.writeFileSync(pref,'fixture preference');
 assert.equal(mine.get().text,defaultRules);
 assert.equal(mine.update({text:'fixture <b>pure text</b>',revision:0}).revision,1);
 assert.equal(other.get().text,'fixture <b>pure text</b>');
 assert.throws(()=>other.update({text:'stale draft',revision:0}),/其他窗口/);
 assert.throws(()=>mine.update({text:'password: fake-fixture',revision:1}),/令牌/);
 assert.throws(()=>mine.update({text:'x'.repeat(6001),revision:1}),/6000/);
 assert.equal(other.update({text:'',revision:1}).text,'');
 assert.equal(ruleStore(dir).get().revision,2);
 assert.equal(fs.readFileSync(pref,'utf8'),'fixture preference');
 assert.deepEqual(fs.readdirSync(dir).sort(),['operating-rules.json','personal-preferences.json']);
});

test('copy prompt embeds real stdio configuration and discovery without raw credentials',()=>{
 const prompt=connectionPrompt('定向示例');
 assert.ok(prompt.includes(JSON.stringify(clientConfig(),null,2)));
 for(const text of ['stdio','CodexBridge.exe','--mcp','workspace','tools/list','mdy_workflow','mdy_receipt','mdy_acting_account','mdy_api_catalog','mdy_parallel_reads','定向示例'])assert.ok(prompt.includes(text),text);
 assert.doesNotMatch(prompt,/https?:\/\/|"token"|"accountId"|"password"/);
});