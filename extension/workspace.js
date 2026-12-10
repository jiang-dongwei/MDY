const text = {type:'string'};
const id = {type:'string',minLength:1};
const taskId={...id,pattern:'^[A-Za-z0-9_-]+$',maxLength:150};
const kind = {enum:['JH','SJ']};
const page = {type:'integer',minimum:1};
const size = {...page,maximum:100};
const dates = {month:text,from:text,to:text};
const pagination = {page,size};
const listing = {page,size,q:text,owner:text,status:text,coverage:text,assistantRole:text,assistantName:text};
const contract = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const grid = {
  columns:{type:'object',description:'稳定的原始列编号 → 精确候选值数组。空字符串选中空白单元格；空数组取消本列所有选择；省略该键清除本列筛选。',
    patternProperties:{'^(0|[1-9][0-9]*)$':{type:'array',items:text,uniqueItems:true}},additionalProperties:false},
  columnSort:{type:'string',pattern:'^(?:(0|[1-9][0-9]*):(asc|desc))?$',description:'原始列编号:asc 或 :desc；空字符串或省略恢复默认排序。'}
};
const projectKinds = {enum:['','internal','customer']};
const workKinds = {enum:[...projectKinds.enum,'unassigned']};
const recordList = {...listing,...grid,planFilter:{enum:['','linked','unlinked']},coverage2:text,statsGroup:text};
const summaryField = {enum:['created','updated','completed']};
const reviewFields = {kind:{enum:['','project','task']},status:{enum:['','pending','approved','rejected']}};
const boardList = {...pagination,kind:text,q:text};
const codexList = {page,q:text,...grid};
export const commissionRead='records.commissionSummary';
export const taskCompletionRead='records.taskCompletion';
export const engineeringRead='records.engineeringResults';
const engineeringSelection={taskId,projectId:id,number:{...id,maxLength:100},version:{...id,maxLength:100}};

const routes = {
  'records.projectStageStatus':['/api/records/project-todos',{projectId:id,stage:{enum:['tasks','keys','plan']}},['projectId','stage']],
  'records.taskSchedule':['/api/records/tasks',{taskId:{...id,pattern:'^[A-Za-z0-9_-]+$'}},['taskId']],
  'records.projectTaskTypes':['/api/records/project-task-types',{projectId:id},['projectId']],
  [taskCompletionRead]:['/api/records/tasks',{taskId:{...id,pattern:'^[A-Za-z0-9_-]+$'}},['taskId']],
  [engineeringRead]:['/api/records/tasks',engineeringSelection,Object.keys(engineeringSelection)],
  'records.trash':['/api/trash',{}],
  'records.projectTodos':['/api/records/project-todos',{...pagination,...grid,projectNumber:text,pendingOnly:{type:'boolean'}}],
  'records.projectPage':['/api/records/projects',recordList],
  'records.taskPage':['/api/records/tasks',{...recordList,projectId:id,projectKind:projectKinds,field:summaryField,...dates}],
  'records.planPage':['/api/plans',{...listing,...grid,assistant:text,priority:{enum:['','P1','P2','P3']},group:{enum:['project','owner']},
    sort:{enum:['updated-desc','updated-asc','owner-asc','owner-desc','number-asc','number-desc','title-asc','title-desc']}}],
  'records.workPage':['/api/work-tasks',{...listing,...grid,projectId:id,projectKind:workKinds,executor:text,...dates}],
  'records.summary':['/api/records/summary',{field:summaryField,...dates,projectKind:projectKinds}],
  'records.listSummary':['/api/records/list-summary',{}],
  'records.overdue':['/api/work-tasks/overdue-summary',{...dates,projectKind:projectKinds}],
  'records.requestPage':['/api/records/requests',{...pagination,q:text,...reviewFields}],
  'records.projectSubmissionPage':['/api/records/project-todos',{page,...grid}],
  'records.boardPage':['/api/boards',boardList],
  'records.projectCodex':['/api/records/project-codex',{id,...codexList}],
  [commissionRead]:['/api/commissions',{projectId:{...id,pattern:'^(?!(?:my-tasks|review-queue)$)[A-Za-z0-9_-]+$'}},['projectId']],
  'records.claims':['/api/number-claims',{kind,page,size}],
  'records.availableNumbers':['/api/number-claims/options',{kind},['kind']],
  'records.projectNodes':['/api/records/projects',{projectId:id},['projectId']]
};
export const workspaceReads = Object.fromEntries(Object.entries(routes).map(([op,[url]])=>[op,url]));
export const workspaceSchemas = Object.fromEntries(Object.entries(routes).map(([op,[,fields,required]])=>[op,contract(fields,required)]));
workspaceSchemas['records.projectCodex']={...workspaceSchemas['records.projectCodex'],oneOf:[contract(codexList),contract({page,id},['id'])]};
workspaceSchemas['records.changeCompletion']=contract({taskId:{...id,pattern:'^[A-Za-z0-9_-]+$'},action:{enum:['submit','approve','reject']},before:{type:'object'},note:text,completedAt:id,evidence:{type:'array',items:contract({name:id,url:id,category:text},['name','url'])}},['taskId','action','before']);
const engineeringWrite={...engineeringSelection,url:{...id,maxLength:2048},libraryComplete:{type:'boolean'},before:{type:'object'}};
const engineeringRequired=[...Object.keys(engineeringSelection),'url','before'];
workspaceSchemas['records.associateEngineeringResult']=contract(engineeringWrite,engineeringRequired);
workspaceSchemas['records.completeWithEngineering']=contract({...engineeringWrite,completionBefore:{type:'object'},completedAt:id,note:{...id,maxLength:2000}},
 [...engineeringRequired,'completionBefore','completedAt','note']);
workspaceSchemas['records.claimNumber']=contract({kind,title:id},['kind','title']);
workspaceSchemas['records.linkNode']=contract({taskId:id,planId:id,nodeId:text,nodeLinks:{type:'array',items:contract({nodeId:id,isKey:{type:'boolean'}},['nodeId','isKey'])},removeNodeIds:{type:'array',minItems:1,maxItems:100,uniqueItems:true,items:id},before:{type:'object'}},['taskId','planId','before']);

workspaceSchemas['records.submitProjectStage']=contract({
  projectId:id,stage:{enum:['tasks','keys','plan']},version:{type:'integer',minimum:0},before:{type:'object'}
},['projectId','stage','version','before']);
workspaceSchemas['records.excludeProjectCheck']=contract({
  projectId:id,issue:id,reason:{type:'string',minLength:1,maxLength:1000},before:{type:'object'}
},['projectId','issue','reason','before']);
workspaceSchemas['records.setProjectTaskType']=contract({projectId:id,type:id,notRequired:{type:'boolean'},reason:{type:'string',maxLength:500},before:{type:'object'}},['projectId','type','notRequired','before']);

export function workspacePath(op,params={}) {
  const [url,fields] = routes[op];
  if(op==='records.projectTaskTypes')return url+'?id='+encodeURIComponent(params.projectId);
  if(op==='records.projectNodes')return url+'/'+encodeURIComponent(params.projectId)+'/nodes';
  if(op===taskCompletionRead)return url+'/'+encodeURIComponent(params.taskId)+'/completion';
  if(op===engineeringRead)return url+'/'+encodeURIComponent(params.taskId)+'/engineering-results'+(params.number?'?'+new URLSearchParams({q:params.number}):'');
  if(op===commissionRead)return url+'/'+encodeURIComponent(params.projectId);
  if(op==='records.requestPage'||op==='records.boardPage')return url; // Website loads its visible list before filtering.
  const query=new URLSearchParams();
  if(op.endsWith('Page')||op==='records.claims'){
    query.set('page',params.page??1);
    if(op==='records.projectSubmissionPage')query.set('reviewOnly','1');
    else query.set('size',params.size??50);
  }else if(op==='records.projectCodex')query.set('page',params.page??1);
  else if(op==='records.projectTodos'&&Object.keys(params).length){
    query.set('page',params.page??1);query.set('size',params.size??100);
  }
  for(const [key,value] of Object.entries(params)){
    if(!Object.hasOwn(fields,key)||key==='page'||key==='size'||value==='')continue;
    if(key==='pendingOnly'){if(value)query.set(key,'1');}
    else if(key==='columns'){if(Object.keys(value).length)query.set(key,JSON.stringify(value));}
    else if(key==='q'){if(value.trim())query.set(key,value.trim());}
    else query.set(key,value);
  }
  return query.size ? url+'?'+query : url;
}
