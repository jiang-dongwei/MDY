import {websiteGuide} from '../../extension/website-guide.js';
import {object} from './domains.mjs';
import {readRules,rulesBoundary,rulesPrecedence} from './rules.mjs';

export const workflowTool={name:'mdy_workflow',description:'读取本机规则中心的最新操作指导。只读，无需登录。',inputSchema:object({topic:{enum:['overview','rules','schedule','followup','batch','confirmation','drawing','accounts','browser','api','workspace','engineering']}})};
const engineering=[
 '用 mdy_records 的 records.engineeringResults 预检 taskId、projectId、工程成果的确切 number/version。必须是同一任务可选的已发布成果；缺失、占用、版本未核实、权限不足均不关联。',
 '仅追加：将返回的 before 原样传给 records.associateEngineeringResult，同时提供已核对的钉钉资料 url；HD 仅在用户确认硬件产品信息总库资料齐全时传 libraryComplete:true。不会替换已有成果。',
 '需要同时送审时，先读取 records.taskCompletion，把完整结果作为 completionBefore，与同一成果的 before、实际 completedAt、note 一起预览 records.completeWithEngineering。用 mdy_batch allowReview:true 执行确认过的同一个预览；不提前创建两条互相失效的预览。',
 '工程审核使用已关联成果，不凭空构造 evidence。关联后回读，任务和审核依据未变化才提交；pending 是待审核，不代表任务已完成。异常时保留原账号、jobId/requestId，只回查；不要重发或自动撤销。',
 '预检不支持或官网未返回可核对版本时，打开对应项目和任务的「工程成果」手工核对；不改用令牌或别的账号绕过。'
];
export function workflow(topic='overview'){
 if(topic==='engineering')return engineering;
 const current=readRules(),lines=key=>current.sections[key].split('\n').filter(Boolean);
 const topics={accounts:[...lines('identity'),...lines('permissions'),'如果已有其他独立授权、身份核验通过且官网对同一任务明确允许该操作的账号，主动列出候选并问用户选择；不自动执行、不沿用旧预览。canResolve 仅指本机历史核对，不是网站权限。'],browser:lines('browser'),api:lines('routing'),rules:current,workspace:lines('workspace'),
  schedule:[...lines('schedule'),...lines('custom')],followup:lines('review'),batch:lines('batching'),confirmation:current.sections.confirmation,
  drawing:{guide:websiteGuide,instructions:current.sections.drawing}};
 if(topic==='overview')return {precedence:rulesBoundary+' '+rulesPrecedence,confirmation:topics.confirmation,accounts:topics.accounts,browser:topics.browser,rules:current,schedule:topics.schedule,followup:topics.followup,batch:'用 topic=batch 读取分批与依赖。',drawing:'用 topic=drawing 读取制图指导和网站模型。',api:'用 topic=api 读取选路指导。',workspace:'用 topic=workspace 查看工作台查询。',engineering:'用 topic=engineering 查看工程成果预检、关联与完成审核。'};
 if(!Object.hasOwn(topics,topic))throw Error('未知流程主题');return topics[topic];
}