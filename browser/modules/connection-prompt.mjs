import {clientConfig} from '../client-setup.mjs';
import {settings} from '../common.mjs';
export function connectionPrompt(example){
 return [
  `使用已安装的 MDY 计划站浏览器 ${settings.version}，通过本机工作区 MCP 安全查询和处理计划站。`,
  '优先复用已有 MCP；若尚未配置，使用以下本机 stdio 配置，然后在原项目对话加载工具。这不是 HTTP/SSE 地址：',
  JSON.stringify(clientConfig(),null,2),
  '先运行 tools/list、mdy_workflow（topic=rules）读取本机当前规则；用 mdy_connection 检查桥接、mdy_receipt 回读原任务结果、mdy_acting_account 核对当前账号，必要时用 mdy_accounts 选择。只用已连接且身份核验通过的账号处理官网授权的事项。',
  '按能力与权限选择 MCP 或已启用的官方 API。mdy_api_catalog 查看 OpenAPI，目录不是传输地址也不是授权。独立查询可用 mdy_read_batch 或 mdy_parallel_reads 限量并行。',
  '每项写入只走一条路线：核对目标与权限，展示预览，取得本次确认，按原账号和回执核对是否生效。待审核或结果未知不换路重发。不要索取、转发或显示任何凭据。',
  ...(example?['这次任务：'+example]:[])
 ].join('\n\n');
}