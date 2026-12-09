import {websiteGuide} from '../../extension/website-guide.js';
import {object} from './domains.mjs';
import {readRules,rulesBoundary,rulesPrecedence} from './rules.mjs';

export const workflowTool={name:'mdy_workflow',description:'读取本机规则中心的最新操作指导。只读，无需登录。',inputSchema:object({topic:{enum:['overview','rules','schedule','followup','batch','confirmation','drawing','accounts','browser','api','workspace']}})};
export function workflow(topic='overview'){
 const current=readRules(),lines=key=>current.sections[key].split('\n').filter(Boolean);
 const topics={accounts:[...lines('identity'),...lines('permissions'),'如果已有其他独立授权、身份核验通过且官网对同一任务明确允许该操作的账号，主动列出候选并问用户选择；不自动执行、不沿用旧预览。canResolve 仅指本机历史核对，不是网站权限。'],browser:lines('browser'),api:lines('routing'),rules:current,workspace:lines('workspace'),
  schedule:[...lines('schedule'),...lines('custom')],followup:lines('review'),batch:lines('batching'),confirmation:current.sections.confirmation,
  drawing:{guide:websiteGuide,instructions:current.sections.drawing}};
 if(topic==='overview')return {precedence:rulesBoundary+' '+rulesPrecedence,confirmation:topics.confirmation,accounts:topics.accounts,browser:topics.browser,rules:current,schedule:topics.schedule,followup:topics.followup,batch:'用 topic=batch 读取分批与依赖。',drawing:'用 topic=drawing 读取制图指导和网站模型。',api:'用 topic=api 读取选路指导。',workspace:'用 topic=workspace 查看工作台查询。'};
 if(!Object.hasOwn(topics,topic))throw Error('未知流程主题');return topics[topic];
}