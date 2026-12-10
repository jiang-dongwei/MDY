import assert from 'node:assert/strict';
import test from 'node:test';
import {ApiAdapter} from '../extension/api.js';
import {site} from './v25-helpers.js';

const unknownChecks=impact=>{
 assert.deepEqual(impact.siteChecks.newMissingNodes,{status:'unknown'});
 assert.deepEqual(impact.siteChecks.overdue,{status:'unknown'});
};

test('graph batch preview reports target-plan changes and keeps estimated duration separate',async()=>{
 const web=site();web.add('GRAPH');
 const record=web.records.get('GRAPH');record.forecastDate='2026-12-20';
 const api=new ApiAdapter(web.request);
 const {serverVerified,data}=await api.run({id:'graph',op:'plan.batch',target:{id:'GRAPH',version:1},params:{changes:[
  {op:'node.create',params:{id:'3',name:'Delivery'}},
  {op:'edge.create',params:{fromNodeId:'2',toNodeId:'3',estimateDays:{minimum:3,likely:3,maximum:3}}}
 ]}},{requestId:'graph-test',mode:'preview'});
 assert.equal(serverVerified,false);
 const {collateralImpact,changes}=data;
 assert.deepEqual(collateralImpact.graph.addedNodes,['3']);
 assert.deepEqual(collateralImpact.graph.addedEdges,[{from:'2',to:'3'}]);
 assert.equal(collateralImpact.forecast.status,'unknown');
 assert.equal(collateralImpact.forecast.before,'2026-12-20');
 assert.equal(changes.durationComparison.deltaDays,3);
 unknownChecks(collateralImpact);
 assert.equal(web.calls.some(call=>call.method==='POST'),false);
});

test('project overview link shows current candidate forecast, not projected dates or counts',async()=>{
 const project={id:'P',planId:'OLD',plannedDate:'2026-12-19',targetDate:'2026-12-28'};
 const rows={'/api/session':{actor:'USER_A',role:'admin'},'/api/records/meta':{canAssociate:true,reviewer:true},
  '/api/records/projects':[project],'/api/plans':[{id:'NEW',revision:8,forecastDate:'2026-12-26'}]};
 const seen=[];
 const api=new ApiAdapter(async(path,method='GET')=>{
  assert.equal(method,'GET');seen.push(path);assert.ok(Object.hasOwn(rows,path),path);return structuredClone(rows[path]);
 });
 const preview=planId=>api.run({id:'link',op:'records.link',params:{kind:'project',targetId:'P',planId,before:project}},{mode:'preview'});
 const {data}=await preview('NEW');
 assert.equal(data.collateralImpact.scope,'project_overview_plan_link');
 assert.deepEqual(data.collateralImpact.association,{before:'OLD',after:'NEW'});
 assert.deepEqual(data.collateralImpact.candidatePlan,{id:'NEW',revision:8,forecastDate:'2026-12-26'});
 assert.deepEqual(data.collateralImpact.dates,{currentPlanned:'2026-12-19',currentTarget:'2026-12-28',projected:{status:'unknown'}});
 unknownChecks(data.collateralImpact);
 const unlinked=await preview('');assert.equal(unlinked.data.collateralImpact.candidatePlan,null);
 assert.deepEqual(unlinked.data.collateralImpact.association,{before:'OLD',after:null});
 assert.equal(seen.filter(path=>path==='/api/plans').length,1);
});

test('task node link detects additions, removals and key flag changes without claiming quality metrics',async()=>{
 const task={id:'T',projectId:'P',projectPlanId:'GRAPH',nodeSelectionNeedsReview:true,canSelectNodes:true,
  projectNodeDate:'2026-12-19',projectNodeLinks:[{id:1,isKey:false},{id:2,isKey:true}]};
 const rows={'/api/session':{actor:'USER_A',role:'user'},'/api/records/meta':{},'/api/records/tasks':[task],
  '/api/records/projects/P/nodes':{planId:'GRAPH',nodes:[{id:1},{id:2},{id:3}]}};
 const api=new ApiAdapter(async(path,method='GET')=>{
  assert.equal(method,'GET');assert.ok(Object.hasOwn(rows,path),path);return structuredClone(rows[path]);
 });
 const nodeLinks=[{nodeId:'1',isKey:true},{nodeId:'3',isKey:false}];
 const preview=()=>api.run({id:'nodes',op:'records.linkNode',params:{taskId:'T',planId:'GRAPH',nodeLinks,before:structuredClone(task)}},{mode:'preview'});
 const {data}=await preview();
 assert.deepEqual(data.collateralImpact.association.delta,{added:[{nodeId:'3',isKey:false}],removed:[{nodeId:'2',isKey:true}],
  keyFlagChanges:[{nodeId:'1',before:false,after:true}]});
 assert.equal(data.collateralImpact.graphNodesDeleted,false);
 assert.deepEqual(data.collateralImpact.dates.projected,{status:'unknown'});
 unknownChecks(data.collateralImpact);
 // Identical node IDs in a formerly linked plan are not evidence of retained associations.
 task.projectPlanId='OLD';
 let impact=(await preview()).data.collateralImpact;
 assert.equal(impact.association.status,'unknown_baseline');assert.equal(impact.association.delta,null);
 delete task.projectNodeLinks;
 impact=(await preview()).data.collateralImpact;
 assert.equal(impact.association.status,'unknown_baseline');assert.equal(impact.association.before,null);
 assert.deepEqual(impact.association.after,nodeLinks);unknownChecks(impact);
});