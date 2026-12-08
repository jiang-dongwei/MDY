import {aiInstructions} from '../../extension/ai-brief.js';
import {websiteGuide} from '../../extension/website-guide.js';
import {object} from './domains.mjs';
import {actingRules,permissionRules,nextStepRules,accountSelectionRules} from './acting-account.mjs';

export const confirmation='需要选择或确认时，用简短数字菜单说明动作、对象与影响。只有一个待选动作也支持回复 1。单独数字只对应本聊天最近一组尚未回答的选项。目标、账号、版本、影响或预览有效性变化时重新预览确认。已明确授权的同一项工作不重复询问。写入只使用用户实际确认过的预览；数字不能作为跨会话授权。';
const scheduling=[
  '先查当前账号可负责或协助的未结任务，优先处理逾期，再查总图、缺任务、关键节点和完结点。按稳定编号去重。',
  '以项目总图及实际关联的完结节点核对计划完成日期；分别记录原定、当前预计、实际完成和验收日期。任务原定日期与总图冲突时，请有权限的负责人同步核对。',
  '先查前置交付、人员、回板及测试资源。已知日期采用最新可核实反馈；允许估算时给出暂拟日期、所依赖事件和工期。前置日期未知时写相对工期，不填造实际日期。',
  '网站三点估时按自然日。明确以工作日排期时注明采用的工作日历、节假日及调休口径。单个项目的工期和验收人只适用于该项目。',
  '已有任务优先复用，检查同型号、同版本及未生效申请。先确认是否需要该任务，再补缺。先关联正确总图，再选适用关键节点和完结点。'
];
const followup=[
  '恢复已取消任务到待验收：用 records.submit 的 task/update，只传 payload.status=待验收，带原任务完整 before；以同账号官网权限决定直存或申请。已回读生效后，才用 records.linkNode 的 removeNodeIds 移除任务关联（不删图节点）；再回读后方可预览取消。待审、结果不明时不进入下一步。',
  '网页计划图的「提交并自动审核」对应 mdy_review 的 review.submit。先保存开工日期并确保有连线，在原账号预览；用户确认该动作后，用 mdy_batch（allowReview:true）执行同一预览。只报告官网最终状态，不再调用 review.approve。',
  '操作前检查项目质量问题、任务类型适用性和对应提交入口。暂不可提交时查明阻塞项；已默认通过的记录保留并跳过。',
  '先读取会话、权限、当前状态和既有申请。直存与送审按本次账号及预览判断。要求不送审时，对必须走审核的事项列出负责人和下一步。',
  '回读申请结果、任务字段、关联节点和待办列表；分别说明是否已提交、是否生效、逾期待办是否消失。未知结果先查原回执。',
  '按人合并待跟进事项，给出项目或任务编号、最前一至两个未完成节点、负责人、时间或阻塞条件。需要对外沟通时先写简短草稿。'
];
const batch=[
  '先按登录账号分批，用 mdy_read_batch 读取待办、涉及的任务/项目及执行依据；记录稳定 ID、当前版本/完整 before、已有申请和当前权限。读取不是网站原子快照，必须在正式执行时重新校验。',
  '只把已就绪的事项纳入本批；将同一份计划图、同一版本的兼容编辑按依赖顺序合成一次 plan.batch 预览，保留未修改字段，不把审核、其他计划图或任意脚本混入。不同任务或项目分别预览，展示确切对象、变更及直存/审核影响，取得一次明确的整批确认。',
  '用 mdy_batch 按账号和对象依赖执行。跨对象确有依赖时，用 dependsOn 引用本批前面项的 accountId 和 previewJobId；前置未证实生效时不派发后续。同账号严格保序，跨账号最多三个独立目标同时。默认跳过未证实的直存；要送审或执行未证实可直存的项，先说明可能影响并另获确认。',
  '明确送审或审批用 allowReview；未知是否直存时，若用户在本次预览已接受可能待审，可用 allowUnclassified:true 执行原预览，不重复确认。要求不送审时，两个选项都不要启用。',
  '按原账号、jobId/requestId、申请编号及对象编号报告：业务生效、已送审待生效、未执行、无变化、结果未知。只回查待核对项；未知的不重发，已生效的不重复写入，状态或版本变化后重新读取和预览。'
];
const accounts=[
  actingRules,
  accountSelectionRules,
  permissionRules,
  nextStepRules,
  '使用 mdy_acting_account 核验执行账号；需选择时用 mdy_accounts 查看会话状态后列出简短选项。只有站点在当前授权范围内明确返回审批人时才引用其信息；不代替审批人执行。',
  '先运行 mdy_accounts。按 accountId 匹配保存的 expectedUsername、服务器 username 和显示姓名 actor，verified 为 true 后再读取业务。多个账号分别核对，重名只按登录账号辨认。',
  '已保存账号可在账号面板切换，或用该 accountId 调用 mdy_login 并读回原 jobId。未切换成功、身份不符或需要本人验证时暂停该账号的业务操作。切换后用 mdy_site 的 site.session 只读复核；批量操作按账号分别预览并回读。'
];
const browser=[
  '从桌面入口或任务栏打开 MDY 计划站。新标签页（＋ 或 Ctrl+T）打开 Google 首页。设置中的 16 种配色只改变浏览器控件，可随时切换。',
  '日常跟进优先使用支持 MCP 并能保留项目上下文的 AI，沿用原项目对话，先核对当前登录人、网站记录及上次结果。首次配置后，若已有对话未加载工具，可在同一项目内新开对话。',
  '每 5 分钟后台检查更新。下载校验完成后，计划站前台窗口提醒重启；稍后会延迟 10 分钟。更新失败可再次检查。立即重启会保存账号和标签页，并由安装程序自动打开新进程。',
  '更新后用 mdy_connection 和 mdy_receipt 查看窗口运行版本 browserVersion；再用 mdy_accounts 核对账号及身份。运行版本仍旧、身份未核验时不要报告升级或切换成功。',
  '网页下载无需 MCP。通过 mdy_site 的 site.permissions 核对具体权限，未收到结果时按原 jobId 调用 mdy_receipt，不重发。',
  '用户主动要求修改个人偏好时，先展示全文并说明仅保存到本机、不上传，取得本轮数字确认后再保存。'
];
const api=[
  '跨账号的独立只读查询可用 mdy_parallel_reads，逐项指定 accountId 及 api 或 mcp 通道，最多三个查询同时进行。不会换通道重试。',
  '只读查询无需确认；同一账号可限量并行独立查询。写入按已展示的变化分批确认一次；可按目标复用仍新鲜的准备信息，不逐条询问。回执能明确证明目标、已生效字段和版本，或给出明确的审核申请时，不再重复查询。回执不足仅按目标补查，不把 HTTP 成功当作已生效，不跨路重发。',
  '用 mdy_api_tokens 指定已授权的 accountId 查看 status 或 list。prepare 须提供简短 purpose（不要包含敏感内容）；只准备请求，用户须在相应窗口的「连接 → 官方 API」本机确认。不会提供令牌原文或自动重试。',
  '用 mdy_api_catalog 查询自动更新的官方 OpenAPI 接口目录；可按 method、path 或 query 过滤，refresh=true 请求刷新。status=stale 时只能参考上次成功的目录，结合 lastCheckedAt 判断时效。',
  '目录只发现接口；discovered_only 不代表调用权限。mdy_api_business 支持固定的查询和任务状态／计划日期修改；须由本人在对应窗口启用自己指定的令牌。该指定不等于官网核验了令牌归属。写入每批须在桌面确认。现有 MCP 查询不变。',
  '不固定 MCP 或 API 优先级。按操作能力、已核验账号、权限和依赖选路；可限量并行独立读取，不因目录更新启用新操作，不跨路重发写入。'
];
const workspace=[
  '项目「不需要此类型」：用 mdy_records 的 records.projectTaskTypes 按 projectId 读取；把返回的 before 原样用于 records.setProjectTaskType 预览，指定类型、是否不需要及原因。只确认一次；以项目字段和缺项待办双回读为准。不同于 records.excludeProjectCheck。',
  '新版工作台使用已核验账号，通过 mdy_records 查询，schema=true 可查参数；mdy_read_batch 可批量查询同一账号。',
  '项目、任务、图库、节点工作用 records.projectPage/taskPage/planPage/workPage。搜索返回的 facets 并传回原值；columns 与 columnSort 使用原始列号，不用当前界面位置。换筛选、排序或清除条件后，从第 1 页读。使用服务器返回的 total 和 sums。',
  '人员汇总与逾期分别用 records.summary 和 records.overdue。项目待办用 records.projectTodos（page: 1）；pending 是待办数，total 是当前筛选的明细总数。审核申请用 records.requestPage，项目提交记录用 records.projectSubmissionPage，两者不可互代。',
  'Codex 任务用 records.projectCodex，只读且不刷新；板卡用 records.boardPage，与 JH/SJ 编号分开。提成用 records.commissionSummary 查询指定项目，按网站权限返回；计划分期额度不等于当前可申请额。'
];
export const workflowTool={name:'mdy_workflow',description:'新会话读取通用待办、日期、分批、数字确认、工作台查询、官方 API 目录与原终端制图规则。只读，无需登录。',inputSchema:object({topic:{enum:['overview','schedule','followup','batch','confirmation','drawing','accounts','browser','api','workspace']}})};
export function workflow(topic='overview'){
  const topics={accounts,browser,api,workspace,schedule:scheduling,followup,batch,confirmation,drawing:{guide:websiteGuide,instructions:aiInstructions}};
  if(topic==='overview')return {precedence:'通用规则只读。个人偏好可调整使用习惯，不改变账号、确认或权限边界。',confirmation,accounts,browser,schedule:scheduling,followup,batch:'用 topic=batch 读取分批准备、确认和核对流程。',drawing:'用 topic=drawing 读取原终端的制图规则；实际操作使用当前 tools/list 返回的模块。',api:'用 topic=api 查看接口目录、刷新状态与权限边界。',workspace:'用 topic=workspace 查看新版工作台查询。'};
  if(!Object.hasOwn(topics,topic))throw Error('未知流程主题');return topics[topic];
}
