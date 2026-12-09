import {clientConfig,serverName} from '../client-setup.mjs';
import {settings} from '../common.mjs';
import {rulesPrecedence} from './rules.mjs';

export function connectionPrompt(){
 const entry=clientConfig().mcpServers[serverName];
 const toml=`[mcp_servers.${serverName}]\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}`;
 return [
  `你在协助使用 MDY 计划站浏览器 ${settings.version}，管理计划图、项目、任务及审核。即使这是新对话，也请按下面顺序开始。`,
  '先发现工具（tools/list）。原对话已经有 MDY 工具就继续原对话；没有就请我在浏览器用「连接 → 一键连接」后重载工具，或在同一项目新开对话。若 Codex 尚未配置，把以下段落添加到 config.toml（请勿覆盖其它服务）：\n'+toml,
  '这是 Windows 本机 stdio，不是 HTTP。官网 OpenAPI 目录是 https://plan.fpgabbs.cn/api/openapi.json；它不是 MCP 服务地址。不要读取或索取密码、令牌。',
  `先调用 mdy_workflow（topic=rules 与 topic=accounts）和 mdy_preferences（action=read）。${rulesPrecedence} 只用 mdy_acting_account 核验的已授权账号；多候选不猜、不切号。工具、权限或输入不足就说明阻塞。`,
  '本次任务：仅验证连接。用 mdy_connection 对已核验的 accountId 发起检查，再用同一 accountId 和原 jobId 调 mdy_receipt。报告浏览器版本、核验登录名和桥是否可用。只有回执证实连通才算成功；不要登录、编辑或索取凭据。'
 ].join('\n\n');
}