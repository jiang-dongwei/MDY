import fs from 'node:fs';
import path from 'node:path';
import {homedir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {home,save} from './common.mjs';
export const serverName='mdy-workspace';
export const clientConfig=()=>({mcpServers:{[serverName]:{command:path.join(home,'CodexBridge.exe'),args:['--mcp','workspace']}}});

export function setupClients(){
  const config=clientConfig(), entry=config.mcpServers[serverName];
  save(path.join(home,'mcp-config.json'),config);
  const dir=process.env.CODEX_HOME||path.join(homedir(),'.codex');
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,'config.toml');
  const section='[mcp_servers.mdy-workspace]\ncommand = '+JSON.stringify(entry.command)+'\nargs = ["--mcp", "workspace"]\n';
  // Exclusive creation also covers installing the browser before Codex.
  try{fs.writeFileSync(file,section,{flag:'wx',mode:0o600});return {registered:true};}
  catch(e){if(e.code!=='EEXIST')throw e;}
  if(fs.readFileSync(file,'utf8').trim()===section.trim())return {registered:true};
  const candidates=[path.join(process.env.LOCALAPPDATA,'Programs/OpenAI/Codex/bin/codex.exe')];
  const found=spawnSync('where.exe',['codex.exe'],{encoding:'utf8',windowsHide:true});
  candidates.push(...(found.stdout||'').split(/\r?\n/).filter(Boolean));
  const base=path.join(homedir(),'.codex/packages/standalone/releases');
  if(fs.existsSync(base))candidates.push(...fs.readdirSync(base).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})).map(v=>path.join(base,v,'bin/codex.exe')));
  const cli=candidates.find(f=>fs.existsSync(f));
  if(!cli)return {registered:false,reason:'可复制连接配置导入 AI 客户端'};
  const run=args=>spawnSync(cli,args,{encoding:'utf8',windowsHide:true,timeout:12000});
  const read=()=>{const x=run(['mcp','get',serverName,'--json']);return x.status===0?JSON.parse(x.stdout).transport:null;};
  const matches=t=>t?.command?.toLowerCase()===entry.command.toLowerCase()&&JSON.stringify(t.args)===JSON.stringify(entry.args);
  const prior=read();if(prior)return {registered:matches(prior),reason:matches(prior)?'':'Codex 已有其他同名连接，可复制配置核对'};
  const added=run(['mcp','add',serverName,'--',entry.command,...entry.args]);
  return {registered:added.status===0&&matches(read()),reason:'可复制连接配置导入 AI 客户端'};
}
