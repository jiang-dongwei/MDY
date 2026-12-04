import {aiInstructions} from '../../extension/ai-brief.js';
import {websiteGuide} from '../../extension/website-guide.js';
import {object} from './domains.mjs';

export const confirmation='需要选择或确认时，用简短数字菜单说明动作、对象与影响。只有一个待选动作也支持回复 1。单独数字只对应本聊天最近一组尚未回答的选项。目标、账号、版本、影响或预览有效性变化时重新预览确认。已明确授权的同一项工作不重复询问。写入只使用用户实际确认过的预览；数字不能作为跨会话授权。';
const scheduling=[
  '先查当前账号可负责或协助的未结任务，优先处理逾期，再查总图、缺任务、关键节点和完结点。按稳定编号去重。',
  '以项目总图及实际关联的完结节点核对计划完成日期；分别记录原定、当前预计、实际完成和验收日期。任务原定日期与总图冲突时，请有权限的负责人同步核对。',
  '先查前置交付、人员、回板及测试资源。已知日期采用最新可核实反馈；允许估算时给出暂拟日期、所依赖事件和工期。前置日期未知时写相对工期，不填造实际日期。',
  '网站三点估时按自然日。明确以工作日排期时注明采用的工作日历、节假日及调休口径。单个项目的工期和验收人只适用于该项目。',
  '已有任务优先复用，检查同型号、同版本及未生效申请。先确认是否需要该任务，再补缺。先关联正确总图，再选适用关键节点和完结点。'
];
const followup=[
  '操作前检查项目质量问题、任务类型适用性和对应提交入口。暂不可提交时查明阻塞项；已默认通过的记录保留并跳过。',
  '先读取会话、权限、当前状态和既有申请。直存与送审按本次账号及预览判断。要求不送审时，对必须走审核的事项列出负责人和下一步。',
  '回读申请结果、任务字段、关联节点和待办列表；分别说明是否已提交、是否生效、逾期待办是否消失。未知结果先查原回执。',
  '按人合并待跟进事项，给出项目或任务编号、最前一至两个未完成节点、负责人、时间或阻塞条件。需要对外沟通时先写简短草稿。'
];
export const workflowTool={name:'mdy_workflow',description:'新会话读取通用待办、日期、数字确认与原终端制图规则。只读，无需登录。',inputSchema:object({topic:{enum:['overview','schedule','followup','confirmation','drawing']}})};
export function workflow(topic='overview'){
  const topics={schedule:scheduling,followup,confirmation,drawing:{guide:websiteGuide,instructions:aiInstructions}};
  if(topic==='overview')return {precedence:'通用规则只读。使用习惯存在冲突时以个人偏好为准。',confirmation,schedule:scheduling,followup,drawing:'用 topic=drawing 读取原终端的制图规则；实际操作使用当前 tools/list 返回的模块。'};
  if(!Object.hasOwn(topics,topic))throw Error('未知流程主题');return topics[topic];
}
