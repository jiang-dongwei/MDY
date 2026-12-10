import {randomUUID} from 'node:crypto';
import {parameterSchemas} from '../../extension/validation.js';
import {checked,readOps} from '../../extension/mcp-policy.js';
export const text={type:'string',minLength:1};
export const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const groups=new Map();
for(const op of Object.keys(parameterSchemas)){
  if(op==='script.execute'||op.startsWith('site.html.'))continue;
  const domain=op.split('.')[0];
  if(!groups.has(domain))groups.set(domain,[]);
  groups.get(domain).push(op);
}
export const domains=[...groups].map(([domain,operations])=>({
  name:'mdy_'+domain,description:domain+' 模块。只读操作直接读取，变更返回预览。schema=true 可查看操作参数。',
  inputSchema:object({accountId:text,op:{enum:operations},schema:{type:'boolean'},params:{type:'object'},target:{type:'object'},tabId:{type:'integer',minimum:1}},['op'])
}));
domains.find(tool=>tool.name==='mdy_review').description+=' 网页计划图「提交并自动审核」选 review.submit；预览后须明确确认，再用 mdy_batch（allowReview:true）提交同一预览。不要追加 review.approve。';
domains.find(tool=>tool.name==='mdy_plan').description+=' plan.scopedUpdate 预览同一已选计划的明确依赖操作（已知备注撤销、官网自动审核、指定连线和实际日期）；展示步骤后一次确认，用 mdy_batch（allowReview:true）执行。简报只返回草稿。';
domains.find(tool=>tool.name==='mdy_records').description+=' records.taskCompletion 按任务稳定 ID 查询完成审核；records.changeCompletion 使用最新完整 before 提交、通过或退回，预览确认后用 allowReview:true。提交需实际日期、非空说明和成果数组；退回需说明。完成审核没有取消；不模拟，也不改日期或节点替代取消。仅普通待验收任务在官网明确支持时可预览 records.submit 的 task/update、完整 before、payload={status:"已取消"}；遇官网拒绝即停止。';
domains.find(tool=>tool.name==='mdy_records').description+=' records.projectGraphs 按项目稳定 projectId 分别查项目总图、任务自有图及节点关联；项目没有总图不代表任务没有分图。生产任务用 production:{model,quantity,batch} 消歧；证据不足或冲突不挂图。';
domains.find(tool=>tool.name==='mdy_records').description+=' 工程成果先用 records.engineeringResults 核对项目、任务、发布编号和版本；只追加用 records.associateEngineeringResult，追加并按实际日期送审用 records.completeWithEngineering（allowReview:true）。先用 mdy_workflow 的 engineering 主题读取步骤。';
export function domainRequest(tool,args){
  const operations=tool.inputSchema.properties.op.enum;
  if(!operations.includes(args.op))throw Error('操作与模块不符');
  if(args.schema)return {schema:parameterSchemas[args.op]};
  const step={id:'step1',op:args.op,params:args.params||{}};
  if(args.target)step.target=args.target;
  const command={protocol:'xutu.command/v1',requestId:randomUUID(),steps:[step]};
  if(args.tabId)command.tabId=args.tabId;
  return {wire:readOps.has(args.op)?'xutu_read':'xutu_preview',args:{command}};
}

export const readBatchTool={name:'mdy_read_batch',description:'一次排队读取同一账号的 1 至 12 个只读操作，按顺序独立返回各项结果。不是网站原子快照；写入仍需各自预览确认。原 jobId 用 mdy_receipt 读取。',
  inputSchema:object({accountId:text,tabId:{type:'integer',minimum:1},items:{type:'array',minItems:1,maxItems:12,
    items:object({op:{enum:[...readOps].filter(op=>parameterSchemas[op]&&!op.startsWith('site.html.'))},params:{type:'object'},target:{type:'object'}},['op'])}},['items'])};
export function readBatchRequest({items,tabId}){
  const allowed=readBatchTool.inputSchema.properties.items.items.properties.op.enum;
  if(!Array.isArray(items)||items.length<1||items.length>12)throw Error('需要 1 至 12 个只读操作');
  const steps=items.map((item,index)=>{
    if(!allowed.includes(item?.op))throw Error('批量读取不接受写操作');
    return {id:'read'+(index+1),op:item.op,params:item.params??{},...(item.target===undefined?{}:{target:item.target})};
  });
  return checked({protocol:'xutu.command/v1',requestId:randomUUID(),execution:{continueOnError:true},steps,...(tabId===undefined?{}:{tabId})});
}
