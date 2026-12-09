import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ruleStore,defaultRules} from './modules/rules.mjs';
import {connectionPrompt,guidePrompt} from './modules/connection-prompt.mjs';
import {clientConfig,serverName} from './client-setup.mjs';
import {guidePhrases} from './desktop/guide-phrases.mjs';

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
 const prompt=connectionPrompt(),entry=clientConfig().mcpServers[serverName];
 assert.ok(prompt.includes(`[mcp_servers.${serverName}]\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}`));
 for(const text of ['stdio','tools/list','mdy_workflow','mdy_receipt','mdy_acting_account','https://plan.fpgabbs.cn/api/openapi.json'])assert.ok(prompt.includes(text),text);
 assert.doesNotMatch(prompt,/"token"|"accountId"|"password"/);
 for(const id of Object.keys(guidePhrases)){
  const copied=guidePrompt(id);
  assert.ok(copied.length>120,id);assert.ok(copied.includes('mdy_preferences'),id);
  assert.doesNotMatch(copied,/config\.toml|CodexBridge\.exe|mcp_servers|--mcp/,id);
 }
 assert.match(guidePrompt('submit'),/plan.get.*review.submit.*确认.*待审/);
});

test('migration preserves 0.9.28 custom text verbatim and does not restore superseded schedule defaults',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdy-rule-migration-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const legacy='  旧文本文字\n第二行\n';const file=path.join(dir,'operating-rules.json');
 fs.writeFileSync(file,JSON.stringify({schema:1,text:legacy,revision:8}));
 const store=ruleStore(dir),rules=store.get();
 assert.equal(rules.sections.custom,legacy);assert.equal(rules.sections.schedule,'');assert.equal(rules.revision,8);
 assert.equal(JSON.parse(fs.readFileSync(file)).schema,2);
 assert.match(rules.precedence,/个人偏好优先/);
 assert.equal(store.update({section:'routing',revision:8,text:'规则改变'}).sections.custom,legacy);
});