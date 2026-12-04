import {randomUUID} from 'node:crypto';
import {parameterSchemas} from '../../extension/validation.js';
import {readOps} from '../../extension/mcp-policy.js';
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
