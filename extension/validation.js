import {workspaceSchemas} from './workspace.js';
import {permissionSchema} from './permissions.js';
import {productionIdentitySchema} from './plan-relations.js';
// Shared runtime parameter contracts; also exported as JSON Schema.
const string={type:'string'}, nonempty={type:'string',minLength:1}, boolean={type:'boolean'};
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const estimate=object({minimum:{type:'number',minimum:0},likely:{type:'number',minimum:0},maximum:{type:'number',minimum:0}},['minimum','likely','maximum']);
const flowCheck=object({nodes:{type:'array',minItems:1,maxItems:100,items:object({id:nonempty,name:nonempty,content:string,kind:{enum:['outcome','category','event','auxiliary']}},['id','name','kind'])},dependencies:{type:'array',maxItems:300,items:object({from:nonempty,to:nonempty},['from','to'])},works:{type:'array',maxItems:300,items:object({id:nonempty,fromNodeId:nonempty,toNodeId:nonempty,estimateDays:estimate},['id','fromNodeId','toNodeId','estimateDays'])}},['nodes','dependencies']);
flowCheck.description='用户确认的目标图纸清单（已包含本次明确同意的修改），不上传网站；默认逐字、逐编号及逐直接箭头比较，未列出的辅助节点也会被拒绝。kind区分完成成果、原分类、事件和明确同意的辅助点。works是完整的一对一确认工作/连线/估时映射，不是允许AI自行拆分工期。缺少映射不能认证开工依赖或工期。';
const node=object({id:nonempty,name:nonempty,content:string,ownerName:string},['id','name']);
const edgeFields={fromNodeId:nonempty,toNodeId:nonempty,estimateDays:estimate,dashed:boolean,executor:string,actualCompleteDate:string};
const {actualCompleteDate:_completion,...edgeEditFields}=edgeFields;
const priority={enum:["","P1","P2","P3"]};
const planFields={title:nonempty,priority,number:nonempty,owner:nonempty,startDate:string,deadlineDate:string,status:{const:'draft'},nodes:{type:'array',items:node},edges:{type:'array',items:object(edgeFields,['fromNodeId','toNodeId','estimateDays'])}};
export const parameterSchemas={
 'plan.addOtherAssistant':object({assistant:nonempty},['assistant']),
 'plan.setBusinessAssistant':object({expectedBusiness:string,businessAssistant:nonempty},['expectedBusiness','businessAssistant']),
 'plan.create':object({...planFields,flowCheck},['title','number']),
 'plan.update':object({set:object({title:nonempty,priority,startDate:string,deadlineDate:string})},['set']),
 'plan.replace':object({...planFields,replace:{const:true}},['title','nodes','edges','replace']),
 'plan.copy':object({number:nonempty,owner:nonempty,title:nonempty},['number']),
 'plan.delete':object({permanent:boolean}),
 'plan.restoreSnapshot':object({backupId:nonempty},['backupId']),
 'node.create':node,
 'node.update':object({id:nonempty,set:object({name:nonempty,content:string,owner:string})},['id','set']),
 'node.remove':object({id:nonempty},['id']),
 'node.batchUpdate':object({updates:{type:'array',items:object({id:nonempty,set:object({name:nonempty,content:string,owner:string})},['id','set'])}},['updates']),
 'node.renumber':object({mapping:{type:'array',items:object({from:nonempty,to:nonempty},['from','to'])},references:{type:'array',items:object({nodeId:nonempty,field:{enum:['name','content']},before:string,after:string},['nodeId','field','before','after'])}},['mapping']),
 'node.reorder':object({ids:{type:'array',items:nonempty,uniqueItems:true}},['ids']),
 'edge.create':object(edgeFields,['fromNodeId','toNodeId','estimateDays']),
 'edge.update':{...object(edgeEditFields,['fromNodeId','toNodeId']),description:'修改估时、执行人或连线类型；实际完成日期用 progress.complete。'},
 'edge.remove':object({fromNodeId:nonempty,toNodeId:nonempty},['fromNodeId','toNodeId']),
 'task.merge':object({nodeIds:{type:'array',items:nonempty,uniqueItems:true},name:nonempty,content:string,owner:string,executor:string,allowMilestones:boolean},['nodeIds','name']),
 'task.split':object({fromNodeId:nonempty,toNodeId:nonempty,nodes:{type:'array',items:node},segments:{type:'array',items:object({estimateDays:estimate,executor:string,dashed:boolean},['estimateDays'])},allowDurationChange:boolean},['fromNodeId','toNodeId','nodes','segments']),
 'task.assign':object({fromNodeId:nonempty,toNodeId:nonempty,executor:string},['fromNodeId','toNodeId','executor']),
 'task.updateStatus':object({fromNodeId:nonempty,toNodeId:nonempty,actualCompleteDate:string},['fromNodeId','toNodeId','actualCompleteDate']),
 'progress.update':object({fromNodeId:nonempty,toNodeId:nonempty,actualCompleteDate:string},['fromNodeId','toNodeId','actualCompleteDate']),
 'review.reject':object({note:nonempty},['note']),
 'history.restore':object({targetRevision:{type:'integer',minimum:1}},['targetRevision']),
 'project.create':object({number:nonempty,name:nonempty,owner:nonempty},['number','name','owner']),
 'project.assignPlan':{...object({planId:nonempty,planIdFrom:object({stepId:nonempty,field:{const:'targetId'}},['stepId','field']),groupId:string},['groupId']),oneOf:[{required:['planId'],not:{required:['planIdFrom']}},{required:['planIdFrom'],not:{required:['planId']}}]},
 'group.create':object({name:nonempty},['name']),
 'group.update':object({groupId:nonempty,name:nonempty},['groupId','name']),
 'group.remove':object({groupId:nonempty},['groupId']),
 'group.assign':object({name:nonempty,groupId:string},['name','groupId']),
 'script.execute':object({source:nonempty,world:{enum:['MAIN','USER_SCRIPT']}},['source','world']),
 'system.logs':object({requestId:nonempty},['requestId']),
 'system.status':object({requestId:nonempty},['requestId']),
 'system.backup.get':object({backupId:nonempty},['backupId'])
};
const recordKind={enum:['project','task']}, basis={type:'object'};
const projectPayload=object({kind:{enum:['customer','internal']},referenceNumber:nonempty,shortName:nonempty,customerGroupName:string,internalGroupName:string,projectGroupName:string,owner:nonempty,category:string,status:{enum:['已启动','未启动','暂停','已完成','已取消']},startDate:string,targetDate:string,note:string},['kind','referenceNumber','shortName','owner']);
const taskPayload=object({projectId:nonempty,type:nonempty,subject:nonempty,boardName:string,boardSource:{enum:['company','customer','none']},wxNumber:string,owner:nonempty,status:string,completedAt:string,targetDate:string,content:string,deliverable:string,note:string},['projectId','type','subject','owner']);
const payload={oneOf:[projectPayload,taskPayload]};
const taskTransitionPayload=object({status:{enum:['已取消','待验收']}},['status']);
for(const op of ['records.meta','records.projects','records.tasks','records.requests'])parameterSchemas[op]=object({});
Object.assign(parameterSchemas,workspaceSchemas);
parameterSchemas['records.submit']=object({kind:recordKind,action:{enum:['create','update']},targetId:nonempty,before:basis,payload:{oneOf:[projectPayload,taskPayload,taskTransitionPayload]},direct:boolean},['kind','action','payload']);
parameterSchemas['records.review']=object({requestId:nonempty,before:basis,decision:{enum:['approve','reject']},payload,note:string},['requestId','before','decision']);
parameterSchemas['records.link']=object({kind:recordKind,targetId:nonempty,before:basis,planId:string,production:productionIdentitySchema},['kind','targetId','before','planId']);
parameterSchemas['records.projectGraphs']=object({projectId:nonempty,production:productionIdentitySchema},['projectId']);
parameterSchemas['schedule.updateInputs']=parameterSchemas['plan.update'];
const progressEntry=parameterSchemas['progress.update'];
parameterSchemas['progress.complete']={oneOf:[progressEntry,object({updates:{type:'array',minItems:1,maxItems:100,items:progressEntry}},['updates'])],description:'登记一条实际完成日期或用 updates 一次登记同一计划的多条，按一次版本保护提交。'};
const scopedStep=(op,fields)=>object({id:nonempty,op:{const:op},dependsOn:{type:'array',maxItems:1,items:nonempty},...fields},['id','op','dependsOn',...Object.keys(fields)]);
parameterSchemas['plan.scopedUpdate']=object({actions:{type:'array',minItems:1,maxItems:3,items:{oneOf:[
 scopedStep('history.undo',{historyId:nonempty,nodeId:nonempty,before:string,after:string}),
 scopedStep('review.submit',{}),
 scopedStep('progress.complete',{date:nonempty,edges:{type:'array',minItems:1,maxItems:100,items:object({fromNodeId:nonempty,toNodeId:nonempty},['fromNodeId','toNodeId'])}})
]}},reportMilestoneNodeId:nonempty},['actions']);
for(const op of ['graph.relations','graph.inspect','graph.simplify','plan.list','plan.get','plan.export','plan.archive','plan.restore','node.list','edge.list','progress.read','review.status','review.submit','review.approve','history.list','project.list','group.list','task.list','user.list','site.session','system.version','system.health','system.capabilities','site.inspect','site.capabilities','site.context','site.tabs','site.compatibility'])parameterSchemas[op]=object({});
parameterSchemas['site.context']=object({projectGroups:{enum:['all','selected','omit']}});
parameterSchemas['site.permissions']=permissionSchema;
for(const op of ['history.undo','history.redo'])parameterSchemas[op]=object({reviewToken:nonempty});
parameterSchemas['history.list']=object({});
const recordUpdateProof=object({receiptId:nonempty,command:{type:'object'}},['receiptId','command']);
parameterSchemas['history.pending']=object({recordUpdateProof});
parameterSchemas['history.preview']=object({direction:{enum:['undo','redo','point']},historyId:nonempty,point:{enum:['before','after']}},['direction']);
for(const op of ['history.diff','history.restorePoint'])parameterSchemas[op]=object({historyId:nonempty,point:{enum:['before','after']},...(op==='history.diff'?{compareId:nonempty}:{reviewToken:nonempty})},['historyId']);
parameterSchemas['history.resolvePending']=object({acknowledge:{const:true},reviewToken:nonempty,recordUpdateProof},['acknowledge','reviewToken']);
parameterSchemas['site.html.begin']=object({kind:{enum:['raw','offline']}},['kind']);
parameterSchemas['site.html.chunk']=object({exportId:nonempty,offset:{type:'integer',minimum:0}},['exportId','offset']);
parameterSchemas['site.html.release']=object({exportId:nonempty},['exportId']);
parameterSchemas['task.merge'].description='仅支持按顺序列出的至少三个连续链节点；保留首尾、删除中间节点。中间节点必须各一入一出且无分支，首尾不能已有直接边；已有基线或链上完成进度不能直接合并。分支合并须明确映射、估时与外部依赖后使用 plan.batch，不可强行串联。';
export const batchOperations=['plan.update','schedule.updateInputs','node.create','node.update','node.batchUpdate','node.renumber','node.remove','node.reorder','edge.create','edge.update','edge.remove','graph.simplify','task.merge','task.split'];
parameterSchemas['plan.batch']=object({flowCheck,changes:{type:'array',minItems:1,maxItems:100,items:{oneOf:batchOperations.map(op=>object({op:{const:op},params:parameterSchemas[op]},['op','params']))}}},['changes']);
function invalid(path){throw Object.assign(Error('参数不符合约束：'+path),{code:'INVALID_SCHEMA'});}
export function checkSchema(schema,value,path='$'){
 if(schema.oneOf){const matches=schema.oneOf.filter(choice=>{try{checkSchema(choice,value,path);return true;}catch{return false;}});if(matches.length!==1)invalid(path);}
 if(schema.not){let match=true;try{checkSchema(schema.not,value,path);}catch{match=false;}if(match)invalid(path);}
 if(schema.required&&value&&typeof value==='object')for(const key of schema.required)if(!Object.hasOwn(value,key))invalid(path+'.'+key);
 if(schema.const!==undefined&&value!==schema.const)invalid(path);
 if(schema.enum&&!schema.enum.includes(value))invalid(path);
 if(schema.type){const actual=Array.isArray(value)?'array':value===null?'null':typeof value;if(schema.type==='integer'?!Number.isInteger(value):actual!==schema.type)invalid(path);}
 if(typeof value==='number'&&(!Number.isFinite(value)||schema.minimum!==undefined&&value<schema.minimum||schema.maximum!==undefined&&value>schema.maximum))invalid(path);
 if(schema.minLength!==undefined&&value.length<schema.minLength)invalid(path);
 if(schema.pattern!==undefined&&typeof value==='string'&&!new RegExp(schema.pattern).test(value))invalid(path);
 if(schema.type==='object'){
  for(const key of schema.required||[])if(!Object.hasOwn(value,key))invalid(path+'.'+key);
  for(const [key,v] of Object.entries(value)){
   const name=path+'.'+key;
   if(['__proto__','prototype','constructor'].includes(key))invalid(name);
   let known=!!schema.properties&&Object.hasOwn(schema.properties,key);
   if(known)checkSchema(schema.properties[key],v,name);
   for(const [pattern,rule] of Object.entries(schema.patternProperties||{}))if(new RegExp(pattern).test(key)){known=true;checkSchema(rule,v,name);}
   if(!known&&schema.additionalProperties===false)invalid(name);
  }
 }
 if(schema.type==='array'){if(schema.minItems!==undefined&&value.length<schema.minItems||schema.maxItems!==undefined&&value.length>schema.maxItems)invalid(path);if(schema.uniqueItems&&new Set(value.map(x=>JSON.stringify(x))).size!==value.length)invalid(path);if(schema.items)value.forEach((v,i)=>checkSchema(schema.items,v,path+'['+i+']'));}
 return value;
}
export function validateStep(s){
 const changes=s.op==='plan.batch'&&Array.isArray(s.params?.changes)?s.params.changes:[s];
 if(changes.some(c=>c?.op==='edge.update'&&Object.hasOwn(c.params??{},'actualCompleteDate')))
  throw Object.assign(Error('edge.update 不登记实际完成日期；请用 progress.complete 按目标连线预览并回读。'),{code:'INVALID_SCHEMA'});
 if(s.target?.version!==undefined&&s.target?.versionFrom!==undefined)invalid('版本依据只能选择version或versionFrom之一');
 if(parameterSchemas[s.op])checkSchema(parameterSchemas[s.op],s.params||{},s.op);
 if(s.op==='records.submit'&&s.params.action==='update'&&(!s.params.targetId||!s.params.before))invalid('修改记录需要targetId和完整before');
 if(s.op==='records.submit'&&['已取消','待验收'].includes(s.params.payload?.status)&&Object.keys(s.params.payload).length===1&&
    (s.params.kind!=='task'||s.params.action!=='update'))invalid('仅任务的待验收与取消互转可单独提供 status');
 if(s.op.startsWith('records.')&&s.target!==undefined)invalid('记录ID放在params中');
 if(s.target!==undefined)checkSchema(object({id:nonempty,number:nonempty,owner:nonempty,version:{type:'integer',minimum:0},versionFrom:nonempty}),s.target,'target');
 if(/^(node|edge|progress|review|graph)\./.test(s.op)||['task.merge','task.split','task.assign','task.updateStatus','plan.batch','plan.get','plan.update','plan.replace','plan.copy','plan.export','plan.archive','plan.delete','plan.restore','plan.restoreSnapshot','schedule.updateInputs','history.restore'].includes(s.op)){
  if(!s.target?.id&&!s.target?.number)invalid('target.id 或 target.number');
 }
}
