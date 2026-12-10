import assert from 'node:assert/strict';
import test from 'node:test';
import {ApiAdapter} from '../extension/api.js';
import {readBatchRequest} from '../browser/modules/domains.mjs';

const projectId='P', model='FIXTURE-X', quantities=[3,7,50];
const identity=quantity=>({model,quantity,batch:'LOT-'+quantity});
const labelled=({model,quantity,batch})=>`型号：${model}；数量：${quantity}；批次：${batch}`;
const session={actor:'Fixture User',username:'fixture',role:'admin'};
function fixture(){
 const projects=[{id:projectId,number:'FIXTURE-P',planId:''},{id:'OTHER',planId:null}];
 const tasks=quantities.map(quantity=>{
  const subject=labelled(identity(quantity));
  return {id:'T'+quantity,projectId,type:'生产',subject,title:'生产_'+subject,planId:'',projectPlanId:'',projectNodeLinks:[]};
 });
 const plans=quantities.map(quantity=>({id:'G'+quantity,revision:1,title:labelled(identity(quantity))}));
 const writes=[];
 const api=new ApiAdapter(async(path,method='GET',body)=>{
  if(method==='POST'){
   assert.equal(path,'/api/records/link');
   assert.deepEqual(Object.keys(body).sort(),['kind','planId','targetId']);
   const task=tasks.find(row=>row.id===body.targetId);
   assert.ok(task);writes.push(body);task.planId=body.planId;return {status:'linked'};
  }
  assert.equal(method,'GET');assert.equal(body,undefined);
  const data={
   '/api/session':session,'/api/records/projects':projects,'/api/records/tasks':tasks,
   '/api/plans':plans,'/api/records/meta':{canAssociate:true,reviewer:true},'/api/records/requests':[],'/api/work-tasks':[]
  };
  if(path.startsWith('/api/plans/')){
   const row=plans.find(row=>path==='/api/plans/'+row.id);assert.ok(row,path);
   return structuredClone({id:row.id,revision:row.revision,current:{planOwner:session.actor,nodes:[],edges:[],...row.current}});
  }
  assert.ok(Object.hasOwn(data,path),path);return structuredClone(data[path]);
 });
 const run=(op,params,mode='execute',target)=>api.run({op,params,target},{mode,requestId:'fixture'});
 return {projects,tasks,plans,writes,run,
  read:production=>run('records.projectGraphs',{projectId,...(production?{production}:{})}),
  link:(task,planId,production,mode)=>run('records.link',{kind:'task',targetId:task.id,before:structuredClone(task),planId,...(production?{production}:{})},mode)};
}

test('project lookup keeps overview, own graph and node associations separate even without an overview',async()=>{
 const f=fixture();
 Object.assign(f.tasks[1],{planId:'G7',projectPlanId:'FORMER-OVERVIEW',projectNodeId:'2',projectNodeIds:['2','4'],projectNodeLinks:[{id:'2',isKey:true},{id:'4',isKey:false}]});
 f.tasks.push({...f.tasks[1],id:'OUTSIDE',projectId:'OTHER',planId:'OTHER-GRAPH'});
 assert.doesNotThrow(()=>readBatchRequest({items:[{op:'records.projectGraphs',params:{projectId}}]}));
 const {data}=await f.read();
 assert.equal(data.project.overviewPlanId,null);
 assert.deepEqual(data.tasks.map(row=>[row.id,row.ownPlanId]),[['T3',null],['T7','G7'],['T50',null]]);
 assert.deepEqual(data.tasks[1].projectNodeAssociation,{planId:'FORMER-OVERVIEW',legacyNodeId:'2',nodeIds:['2','4'],nodeLinks:[{id:'2',isKey:true},{id:'4',isKey:false}]});
 const reverse=(await f.run('graph.relations',{},'execute',{id:'G7'})).data;
 assert.deepEqual(reverse.projects,[]);
 assert.equal(reverse.tasks[0].ownPlanId,'G7');
 assert.deepEqual(reverse.tasks[0].projectNodeAssociation,data.tasks[1].projectNodeAssociation);
 f.projects[0].planId='OVERVIEW';
 const linked=(await f.read()).data;
 assert.equal(linked.project.overviewPlanId,'OVERVIEW');
 assert.equal(linked.tasks[1].ownPlanId,'G7');
 assert.equal(linked.tasks[1].projectNodeAssociation.planId,'FORMER-OVERVIEW');
 assert.deepEqual(f.writes,[]);
});

test('same model 3, 7 and 50 are disambiguated but a matched project task cannot attach its own graph',async()=>{
 const f=fixture();
 f.tasks.push({...f.tasks[1],id:'OUTSIDE',projectId:'OTHER'});
 for(const quantity of quantities){
  assert.deepEqual((await f.read(identity(quantity))).data.productionMatch,{status:'matched',candidateIds:['T'+quantity],id:'T'+quantity});
 }
 const task=f.tasks[1];
 for(const mode of ['preview','execute'])await assert.rejects(f.link(task,'G7',identity(7),mode),error=>{
  assert.equal(error.code,'UNSUPPORTED_BY_SITE');
  assert.equal(error.outcome,'not_executed');
  assert.equal(error.diagnostic.association.status,'blocked');
  assert.equal(error.diagnostic.productionMatch.task.id,'T7');
  assert.equal(error.diagnostic.productionMatch.plan.id,'G7');
  return true;
 });
 assert.deepEqual(f.writes,[]);
});

test('insufficient, conflicting, ambiguous, and cross-target production evidence never sends POST',async()=>{
 const cases=[
  ['missing input',()=>{},undefined,'G7','INVALID_SCHEMA'],
  ['partial selector',()=>{},{model,quantity:7},'G7','INVALID_SCHEMA'],
  ['wrong quantity',()=>{},identity(7),'G3','VERSION_CONFLICT'],
  ['wrong batch',()=>{},{...identity(7),batch:'OTHER'},'G7','VERSION_CONFLICT'],
  ['unlabelled plan',f=>{f.plans[1].title=`${model} 7 LOT-7`;},identity(7),'G7','VERSION_CONFLICT'],
  ['missing batch',f=>{f.plans[1].title=`型号：${model}；数量：7`;},identity(7),'G7','VERSION_CONFLICT'],
  ['conflicting task title',f=>{f.tasks[1].title='生产_'+labelled({...identity(7),batch:'OTHER'});},identity(7),'G7','VERSION_CONFLICT'],
  ['same-identifiers second task',f=>{f.tasks.push({...f.tasks[1],id:'DUP-T'});},identity(7),'G7','TARGET_AMBIGUOUS'],
  ['same-identifiers second plan',f=>{f.plans.push({...f.plans[1],id:'DUP-G'});},identity(7),'G7','TARGET_AMBIGUOUS'],
  ['partially labelled second task',f=>{f.tasks.push({...f.tasks[1],id:'INCOMPLETE-T',subject:`型号：${model}`,title:''});},identity(7),'G7','VERSION_CONFLICT'],
  ['plan already owned by another task',f=>{f.tasks[0].planId='G7';},identity(7),'G7','VERSION_CONFLICT'],
  ['plan already used as overview',f=>{f.projects[0].planId='G7';},identity(7),'G7','VERSION_CONFLICT'],
  ['target task already has a graph',f=>{f.tasks[1].planId='G3';},identity(7),'G7','VERSION_CONFLICT']
 ];
 for(const [name,change,selection,planId,code] of cases){
  const f=fixture();change(f);
  for(const mode of ['preview','execute'])await assert.rejects(f.link(f.tasks[1],planId,selection,mode),{code},name);
  assert.deepEqual(f.writes,[],name);
 }
});

test('a same-quantity task with a different batch is distinct; conflicts only return candidates',async()=>{
 const f=fixture();
 const subject=labelled({...identity(7),batch:'NEXT'});
 f.tasks.push({...f.tasks[1],id:'T7-next',subject,title:'生产_'+subject});
 assert.equal((await f.read(identity(7))).data.productionMatch.id,'T7');
 assert.equal((await f.read({...identity(7),batch:'NEXT'})).data.productionMatch.id,'T7-next');
 f.tasks[1].title='生产_'+subject;
 const result=(await f.read(identity(7))).data.productionMatch;
 assert.deepEqual(result,{status:'insufficient',candidateIds:['T7']});
 assert.deepEqual(f.writes,[]);
});

test('execution rejects a changed plan batch even after a valid preview',async()=>{
 const f=fixture();
 f.tasks[1].projectId='';
 const params={kind:'task',targetId:'T7',before:structuredClone(f.tasks[1]),planId:'G7',production:identity(7)};
 const result=await f.run('records.link',params,'preview');
 assert.equal(result.serverVerified,false);
 assert.equal(result.data.association.status,'unverified');
 assert.equal(result.data.permission.decision,'unknown');
 f.plans[1].title=labelled({...identity(7),batch:'UPDATED'});
 await assert.rejects(f.run('records.link',params),{code:'VERSION_CONFLICT',outcome:'not_executed'});
 assert.deepEqual(f.writes,[]);
});

test('production identity can combine structured fields, notes, and the first node without fuzzy matches',async()=>{
 const f=fixture(),task=f.tasks[1],graph=f.plans[1];
 Object.assign(task,{subject:'Manufacturing order',title:'Manufacturing order',metadata:{production:{sku:model}},note:'数量：7；批次：LOT-7'});
 Object.assign(graph,{title:'Manufacturing graph',metadata:{production:{sku:model}},note:'数量：7',current:{nodes:[{content:'批号：LOT-7'}]}});
 await assert.rejects(f.link(task,graph.id,identity(7),'preview'),error=>error.diagnostic?.productionMatch?.plan?.id===graph.id);
 graph.current.nodes.unshift({content:'LOT-7 pending text; see next node'});
 await assert.rejects(f.link(task,graph.id,identity(7),'preview'),error=>error.diagnostic?.plan?.status==='insufficient');
 graph.current.nodes[0].content='LOT：OTHER';
 await assert.rejects(f.link(task,graph.id,identity(7),'preview'),error=>error.diagnostic?.plan?.status==='not_found');
 assert.deepEqual(f.writes,[]);
});