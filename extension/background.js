import {pagePlanTarget} from './page-plan-target.js';
import {choosePlanTab} from './active-plan-tab.js';
import {startMcpBridge} from './mcp-bridge.js';
import {claimPairing} from './mcp-connection.js';
import {recoverPlanTab,stablePagePlan} from './mcp-target.js';
import {readOnly} from './mcp-policy.js';
import {redact} from './assistance.js';
import {Executor,validate,fail,VERSION,clean} from './core.js';
import {scopedPlanOp,scopedPlanUpdate,validateScopedPlan} from './scoped-plan-update.js';
import {ApiAdapter,reads,writes} from './api.js';
import {legacyToNative,nativeToLegacy} from './converter.js';
import {validateStep,parameterSchemas} from './validation.js';
import {collectContext} from './context.js';
import {readNativeAnalysis} from './website-guide.js';
import {buildIntake} from './ai-brief.js';
import {collectCompatibility,probeNativeCompatibility} from './compatibility.js';
import {createUpdateChecker} from './updates.js';
import {LocalStore,accountKey} from './local-store.js';
import {createTerminalStorage} from './terminal-storage.js';
import {HistoryManager,isBusinessWrite,legacyWriteRefusal} from './history.js';
import {rememberedLogin,triggerLogin} from './remember-login.js';
import {capturePage,pageChunk,releasePageExport} from './html-export.js';
const privateStore=globalThis.mdyDesktopPrivateStore ?? new LocalStore();
const exportHandles=new Map();
const autoLogin=rememberedLogin(privateStore,{
 inspectSession: inspectLogin,
 submit:async(tab,values)=>(await chrome.scripting.executeScript({target:{tabId:tab.id},world:'ISOLATED',func:triggerLogin,args:[values]}))[0]?.result
});
chrome.tabs?.onUpdated?.addListener((id,change,tab)=>{if(!globalThis.mdyDesktopIdentity&&change.status==='complete'&&tab.url?.startsWith('https://plan.fpgabbs.cn/'))autoLogin.onPage(tab).catch(()=>{});});

async function inspectLogin(tab) {
 try {
  const session = await request(tab, '/api/session');
  if (session.mustChangePassword) return 'manual_verification';
  return session.actor ? 'already_logged_in' : 'logged_out';
 } catch (error) {
  if (error.code === 'NOT_LOGGED_IN') return 'logged_out';
  throw error;
 }
}
async function sessionFor(tab){const session=await request(tab,'/api/session');if(!session.actor||session.mustChangePassword)fail('NOT_LOGGED_IN','请先在MDY 计划站网站登录并完成账号设置。');return session;}
async function exportCommand(tab,op,p){
 const session=await sessionFor(tab);let func,args;
 if(op==='site.html.begin'){func=capturePage;args=[p.kind];}
 else {const handle=exportHandles.get(p.exportId);if(!handle||handle.actor!==session.actor||handle.tabId!==tab.id)fail('EXPORT_CONTEXT_CHANGED','导出已过期或账号/网页变化，请重新导出。');func=op==='site.html.chunk'?pageChunk:releasePageExport;args=[p.exportId,p.offset];}
 const data=(await chrome.scripting.executeScript({target:{tabId:tab.id},world:'ISOLATED',func,args}))[0]?.result;
 if(op==='site.html.begin'){if(!data?.exportId)fail('EXPORT_FAILED');exportHandles.set(data.exportId,{actor:session.actor,tabId:tab.id});if(exportHandles.size>16)exportHandles.delete(exportHandles.keys().next().value);}
 if(op==='site.html.release')exportHandles.delete(p.exportId);return data;
}
const checkUpdates=createUpdateChecker({load:async()=>(await chrome.storage.local.get('releaseCheck')).releaseCheck,save:report=>chrome.storage.local.set({releaseCheck:report})});
async function compatibilityFor(tab){return collectCompatibility({inspect:()=>bridge(tab.id,{kind:'inspect'}),session:()=>request(tab,'/api/session'),plans:()=>request(tab,'/api/plans'),probe:async()=>(await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:probeNativeCompatibility}))[0]?.result,userScripts:async()=>{if(!chrome.userScripts?.getScripts)return false;await chrome.userScripts.getScripts();return true;}});}
const {journal:store,bridge:bridgeStorage}=createTerminalStorage(chrome.storage?.local,privateStore);
async function currentPlanTarget(tabId){
 if (tabId !== undefined) return {tab:await tabFor({tabId}), selection:"explicit"};
 const all=await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'});
 let last;
 if(chrome.windows?.getLastFocused)last=(await chrome.windows.getLastFocused().catch(()=>null))?.id;
 const tab = choosePlanTab(all, last, last);
 return {tab, selection: tab ? 'selected' : all.length ? 'ambiguous' : 'no_page'};
}
async function currentPlanTab() {
 return (await currentPlanTarget()).tab;
}
export async function mcpPlanTarget(command,previous) {
 const explicit=command?.tabId;
 if(explicit!==undefined){
  try{return await currentPlanTarget(explicit);}
  catch{
   if(previous?.operation==='plan.create')return currentPlanTarget();
   const tabs=await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'});
   return recoverPlanTab({tabs,planId:previous?.pagePlanId??command.steps[0]?.target?.id,actor:previous?.account,
    session:sessionFor,inspect:tab=>bridge(tab.id,{kind:'inspect'}),list:tab=>request(tab,'/api/plans')});
  }
 }
 const id=command?.steps?.length===1&&command.steps[0]?.target?.id;
 if(id){
  const tabs=await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'});
  const exact=await recoverPlanTab({tabs,planId:id,session:sessionFor,inspect:tab=>bridge(tab.id,{kind:'inspect'}),list:tab=>request(tab,'/api/plans')});
  if(exact.selection!=='no_target')return exact;
  const sessions=new Map();
  for(const tab of tabs){
   try {
    const {actor}=await sessionFor(tab);
     const record=command.steps[0].op==='plan.restore'?(await request(tab,'/api/trash')).find(item=>item.id===id):await request(tab,'/api/plans/'+encodeURIComponent(id));
     if(record?.id===id){
     const matches=sessions.get(actor)||[];matches.push(tab);sessions.set(actor,matches);
    }
   }catch{/* The session cannot establish access to this plan. */}
  }
  if(sessions.size===1){const matches=sessions.values().next().value,tab=choosePlanTab(matches);return {tab,selection:tab?'background_session':'ambiguous'};}
  return {tab:null,selection:sessions.size?'ambiguous':'no_target'};
 }
 return currentPlanTarget();
}
async function tabFor(e){if(e.tabId){const t=await chrome.tabs.get(e.tabId);if(new URL(t.url).origin!=='https://plan.fpgabbs.cn')fail('PERMISSION_DENIED');return t;}const tabs=await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'});if(tabs.length!==1)fail('TARGET_AMBIGUOUS','请打开唯一MDY 计划站标签页或指定 tabId');return tabs[0];}
async function request(tab,path,method='GET',body){
 const r=await bridge(tab.id,{kind:'api',path,method,body});if(!r?.ok)fail(r?.code||'NETWORK_ERROR',r?.message||'网站连接失败');return r.data;
}
async function bridge(tabId,message){
 try{return await chrome.tabs.sendMessage(tabId,message);}catch(error){
 if(!String(error.message).includes('Receiving end does not exist'))throw error;
 await chrome.scripting.executeScript({target:{tabId},files:['content.js']});
 return chrome.tabs.sendMessage(tabId,message);
 }
}
export const executor=new Executor(store,async(s,e,batch)=>{
 validateStep(s);
 if(s.op==='convert.legacyToNative')return {data:legacyToNative(s.params),serverVerified:false};
 if(s.op==='convert.nativeToLegacy')return {data:nativeToLegacy(s.params),serverVerified:false};
 if(s.op==='system.version')return {data:{version:VERSION,projectStartReceiptVerification:true,taskCreateReceiptVerification:true},serverVerified:false};
 if(s.op==='site.tabs')return {data:(await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'})).map(t=>({id:t.id,title:t.title,active:t.active})),serverVerified:false};
 if(s.op==='system.capabilities'||s.op==='site.capabilities')return {data:{api:Object.keys(reads).concat(writes,['site.context','site.tabs','site.compatibility','site.permissions']),local:Object.keys(parameterSchemas).filter(op=>op.startsWith('site.html.')||['history.list','history.diff','history.undo','history.redo','history.restorePoint','history.resolvePending','history.preview','history.pending'].includes(op)),unavailable:['plan.delete permanent','user.create','user.update','user.disable','role.*','schedule.recalculate','server history'],testStatus:'contract observed; test status varies by operation; see docs/LIVE_TEST_RESULTS.md'},serverVerified:false};
 if(s.op==='system.logs'||s.op==='system.status'){
  const requestId=s.params?.requestId,job=await store.get('job:'+(batch?.scope?batch.scope+':':'')+requestId);
  const history=new HistoryManager(privateStore);
  const reconciled=batch?.actor&&(await history.settled(batch.actor,requestId)||
   legacyWriteRefusal(batch.actor,(await history.state(batch.actor)).pending,job));
  return {data:job?.result||{status:job?'unconfirmed':'not_found',message:job?'此请求已有执行记录但未确认完成；只读核对，不自动重发。':'没有找到执行记录；不代表网站未修改。'},...(reconciled?{historyReconciledRequestId:requestId}:{}),serverVerified:false};
 }
 if(s.op==='system.backup.get')return {data:await store.get('snapshot:'+s.params.backupId)||null,serverVerified:false};
 const tab=await tabFor(e);
 if(batch?.actor&&(await sessionFor(tab)).actor!==batch.actor)fail('HISTORY_CONTEXT_MISMATCH','登录账号在执行期间变化，已停止后续操作。');
 if(s.op.startsWith('site.html.'))fail('EXPORT_USER_ACTION_REQUIRED','网页原文只通过主界面的复制/导出按钮读取，不进入执行日志。');
 if(s.op===scopedPlanOp){
  validateScopedPlan(s);
  if(e.steps.length!==1)fail('INVALID_SCHEMA','范围更新必须使用单独的 MCP 预览，不能嵌入其他命令');
  if(e.mode==='validate')return {data:{valid:true},serverVerified:false};
  const identity=async()=>{
   const info=await globalThis.mdyDesktopIdentity?.requireScopedAccount?.();
   if(!info?.verified)fail('SCOPED_CONTEXT_CHANGED','范围更新仅支持已核验账号的 MDY 工作区');
   const {actor,username,role,mustChangePassword}=await sessionFor(tab);
   if(info.username!==username||info.actor!==actor)fail('SCOPED_CONTEXT_CHANGED','当前账号不再匹配工作区已核验账号');
   return {accountId:info.accountId,actor,username,role,mustChangePassword:!!mustChangePassword,tabId:tab.id,pagePlanId:await stablePagePlan(await bridge(tab.id,{kind:'scopedPlanPage'}),()=>request(tab,'/api/plans'))};
  };
  return scopedPlanUpdate(s,e,{identity,guard:batch?.guard,
   autoReview:()=>bridge(tab.id,{kind:'scopedAutoReview'}),request:(...args)=>request(tab,...args),
   history:{list:actor=>new HistoryManager(privateStore).list(actor),
    preview:(...args)=>new HistoryManager(privateStore,(...input)=>request(tab,...input)).preview(...args),
    restore:(actor,role,token,requestId,beforePost)=>new HistoryManager(privateStore,(...input)=>request(tab,...input),
     {beforeRestoreSubmit:beforePost}).restore(actor,role,{reviewToken:token},requestId,'undo')},
   analyse:async plan=>(await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:readNativeAnalysis,args:[plan]}))[0]?.result});
 }
 if(['history.list','history.diff','history.undo','history.redo','history.restorePoint','history.resolvePending','history.preview','history.pending'].includes(s.op)){
 const session=await sessionFor(tab),history=new HistoryManager(privateStore,async(...args)=>{if(args[1]==='POST'){await batch?.guard?.verify?.();if((await sessionFor(tab)).actor!==session.actor)fail('HISTORY_CONTEXT_MISMATCH');}return request(tab,...args);},{lookupRequest:async requestId=>store.get('job:'+await accountKey(session.actor)+':'+requestId)});let data;
 if(s.op==='history.preview')data=await history.preview(session.actor,s.params,s.params.direction);else if(s.op==='history.pending')data=await history.diagnosePending(session.actor,s.params);else if(s.op==='history.list')data=await history.list(session.actor);else if(s.op==='history.diff')data=await history.diff(session.actor,s.params);else if(e.mode==='preview'||e.mode==='validate')return {data:{valid:true,notice:'预览不修改网站或历史游标'},serverVerified:false};else if(s.op==='history.resolvePending')data=await history.resolvePending(session.actor,s.params);else data=await history.restore(session.actor,session.role,s.params||{},e.requestId,s.op==='history.undo'?'undo':s.op==='history.redo'?'redo':'point');
 if(data.status&&data.status!=='success')throw Object.assign(Error('部分恢复未完成；已成功的目标保留，请查看各项结果。'),{code:data.status==='failed'?(data.outcomes?.find(x=>x.status==='failed')?.code||'RESTORE_FAILED'):data.status.toUpperCase(),outcome:data.outcomes?.some(x=>x.outcome==='unconfirmed')?'unconfirmed':data.outcomes?.some(x=>x.status==='success')?'partially_executed':'not_executed',diagnostic:data});
 return {data,serverVerified:!!data.outcomes?.length&&data.status==='success'};
 }
 if(s.op==='site.compatibility')return {data:await compatibilityFor(tab),serverVerified:false};
 if(s.op==='site.context'){
  const target=s.target?.id||s.target?.number?s.target:await pagePlanTarget(await bridge(tab.id,{kind:'inspect'}), () => request(tab,'/api/plans'));
  const context=await collectContext((path,method,body)=>request(tab,path,method,body),target,s.params);
  if(context.plan){
   try{const result=await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:readNativeAnalysis,args:[context.plan.current]});context.siteAnalysis=result[0]?.result||{available:false,reason:'网页未返回评分'};}
   catch(error){context.siteAnalysis={available:false,reason:error.message};}
   if(!context.siteAnalysis.available){context.complete=false;context.warnings.push('原站评分/计算未读取成功，不能保证状态完整。');}
  }
  context.compatibility=await compatibilityFor(tab);
  context.aiGuidance.intake=buildIntake(context);
  return {data:{...context,tabId:tab.id},serverVerified:!!context.plan&&context.complete};
 }
 if(s.op==='system.health'||s.op==='site.inspect')return {data:await bridge(tab.id,{kind:'inspect'}),serverVerified:false};
 if(s.op==='script.execute'){
 if(e.mode==='validate'||e.mode==='preview')return {data:{warning:'脚本不会执行；无法静态证明其效果',rollback:'not_guaranteed'},serverVerified:false};
 if(!chrome.userScripts?.execute)fail('USER_SCRIPTS_DISABLED','请开启扩展详情中的允许用户脚本；Chrome 135–137 需开发者模式');
 const p=s.params||{};if(typeof p.source!=='string'||!['MAIN','USER_SCRIPT'].includes(p.world))fail('INVALID_SCHEMA','需要 source 字符串及 world');
 let timer;try{const out=await Promise.race([chrome.userScripts.execute({target:{tabId:tab.id},world:p.world,js:[{code:p.source}]}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('脚本超时；无法取消已运行脚本，请检查网页状态'),{code:'SCRIPT_TIMEOUT'})),20000);})]);if(out.some(x=>x.error))fail('SCRIPT_RUNTIME_ERROR','脚本执行错误；详情仅留在网页开发者工具');return {data:clean(out),serverVerified:false,rollback:'not_guaranteed'};}catch(err){fail(err.code||'SCRIPT_RUNTIME_ERROR',err.code?err.message:'浏览器拒绝或脚本异常，请检查用户脚本权限和网页控制台');}finally{clearTimeout(timer);}
 }
 const api=new ApiAdapter(async(path,method,body)=>{let tries=method==='POST'?1:(e.execution?.retry?.maxAttempts||1);for(let i=0;i<tries;i++){try{return await request(tab,path,method,body);}catch(err){if(err.code!=='NETWORK_ERROR'||i===tries-1)throw err;await new Promise(r=>setTimeout(r,Math.min(10000,(e.execution?.retry?.backoffMs||500)*2**i)));}}},{businessCandidates:()=>bridge(tab.id,{kind:'businessCandidates'}),saveSnapshot:(id,value)=>store.set('snapshot:'+id,value),loadSnapshot:id=>store.get('snapshot:'+id),expectedActor:batch?.actor,beforeSubmit:batch?.guard?.verify,onPhase:phase=>{try{chrome.runtime.sendMessage({kind:'executionPhase',requestId:e.requestId,phase}).catch(()=>{});}catch{}}});const guarded=batch?.prepared?await batch.history.protectStep(s,batch.prepared):s;const result=await api.run(guarded,e);if(batch?.prepared)await batch.history.trackStep(result,batch.prepared);return result;
},{
 context:async(e,guard)=>{if(!e.steps.some(s=>isBusinessWrite(s)||s.op===scopedPlanOp||s.op.startsWith('history.')||['system.logs','system.status'].includes(s.op)))return null;const tab=await tabFor(e),session=await sessionFor(tab);if(guard&&session.actor!==guard.account)fail('TARGET_CHANGED','登录账号已变化，请重新预览。');return {...session,tab,guard,scope:await accountKey(session.actor)};},
 before:async(e,ctx)=>{
 if(e.steps.length!==1&&e.steps.some(s=>s.op===scopedPlanOp))fail('INVALID_SCHEMA','范围更新必须作为单独的 MCP 预览');
 if(!e.steps.some(isBusinessWrite)||['validate','preview'].includes(e.mode))return ctx;
 if(e.steps.some(s=>['history.undo','history.redo','history.restorePoint','history.resolvePending','history.preview','history.pending'].includes(s.op)))fail('INVALID_SCHEMA','历史恢复与业务写入请分成独立批次。');
 const history=new HistoryManager(privateStore,(...args)=>request(ctx.tab,...args),{lookupRequest:id=>store.get('job:'+ctx.scope+':'+id)});
 const prepared=await history.prepare(ctx.actor,e);return {...ctx,history,prepared};
 },
 after:async(e,result,ctx)=>ctx?.prepared?ctx.history.finish(ctx.actor,ctx.prepared,e,result):undefined
});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('ui.html'))return;
 (async()=>{
  if(message.kind==='openSite'){const tabs=await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'});if(tabs.length)await chrome.tabs.update(tabs[0].id,{active:true});else await chrome.tabs.create({url:'https://plan.fpgabbs.cn/'});return {opened:true};}
  if(message.kind==='currentPlanTab'){const t=await currentPlanTab();return {tabId:t?.id||null};}
  if(message.kind==='tabs')return (await chrome.tabs.query({url:'https://plan.fpgabbs.cn/*'})).map(t=>({id:t.id,title:t.title,active:t.active}));
  if(message.kind==='updates')return checkUpdates();
  if(message.kind==='loginStatus')return autoLogin.status();
  if(message.kind==='loginSave'){const saved=await autoLogin.save(message.account,message.password);if(message.tabId)await autoLogin.onPage(await tabFor(message)).catch(()=>{});return saved;}
  if(message.kind==='loginClear')return autoLogin.clear();
  if(message.kind==='exportHistory'){
   const tab=await tabFor(message), session=await sessionFor(tab);
   const history=new HistoryManager(privateStore,(...args)=>request(tab,...args));
   const state=await history.state(session.actor);
   if((await sessionFor(tab)).actor!==session.actor)fail('HISTORY_CONTEXT_MISMATCH');
   return redact({scope:'本浏览器当前账号最近十批',cursor:state.cursor,entries:state.entries,pending:state.pending,partial:state.partial});
  }
  if(message.kind==='export'){const op='site.html.'+message.action;validateStep({id:'export',op,params:message.params});if(!['site.html.begin','site.html.chunk','site.html.release'].includes(op))fail('INVALID_SCHEMA');return exportCommand(await tabFor(message),op,message.params);}
  if(message.kind==='run'){const e=message.command;if(e?.steps?.some(s=>s.op?.startsWith('site.html.'))){validate(e);if(e.steps.length!==1)fail('INVALID_SCHEMA','网页导出请使用独立指令，不与业务操作混合');const s=e.steps[0];validateStep(s);if(!['site.html.begin','site.html.chunk','site.html.release'].includes(s.op))fail('INVALID_SCHEMA');const value=['preview','validate'].includes(e.mode)?{valid:true}:await exportCommand(await tabFor(e),s.op,s.params);return {protocol:'xutu.result/v1',requestId:e.requestId,status:'success',steps:[{id:s.id,status:'success',serverVerified:false,data:value}],notice:'此导出不写入日志或批次历史'};}return executor.run(e);}
  fail('INVALID_SCHEMA');
 })().then(reply,e=>reply({status:'failed',...(message.command?.requestId?{requestId:message.command.requestId}:{}),code:e.code||'INTERNAL_ERROR',message:e.message}));return true;
});
// An upgrade invalidates only the cached release response. User storage keeps its existing keys.
chrome.runtime.onInstalled.addListener(async() => {
 await chrome.storage.local.remove('releaseCheck');
 if(chrome.storage?.local)resumeMcp?.();
});

let resumeMcp;
if(chrome.storage?.local){
async function mcpIdentity(config,command){
 const tab=await tabFor({tabId:config.tabId}),session=await sessionFor(tab);
 const step=command.steps[0], target=step.target;
 const result={tabId:tab.id,account:session.actor,role:session.role,operation:step.op};
 if(step.op==='plan.create')return result;
 result.pagePlanId=(step.op!==scopedPlanOp&&target?.id)||await stablePagePlan(await bridge(tab.id,{kind:step.op===scopedPlanOp?'scopedPlanPage':'inspect'}),()=>request(tab,'/api/plans'));
 if(step.op===scopedPlanOp)result.username=session.username;
 if(target?.id||target?.number){
  const api=new ApiAdapter((...args)=>request(tab,...args));
  const id=await api.resolve(target);
  if(result.pagePlanId!==id&&step.op!=='plan.restore')fail('TARGET_CHANGED','当前页未选中指令目标，请打开该计划后重新读取。');
  const record=step.op==='plan.restore'?(await request(tab,'/api/trash')).find(p=>p.id===id):await request(tab,'/api/plans/'+encodeURIComponent(id));
  if(!record)fail('TARGET_NOT_FOUND','找不到指令目标。');
  Object.assign(result,{id,revision:record.revision,review:record.review?.status??null});
  if(step.op==='plan.batch')Object.assign(result,{planOwner:record.current?.planOwner??null,mustChangePassword:session.mustChangePassword===true});
 }
 return result;
}
const mcpBridge = startMcpBridge({
 storage: bridgeStorage,
 resolveTarget: mcpPlanTarget,
 schedule:setTimeout,
 desktopWait:globalThis.mdyDesktopIdentity?.waitForJobs===true,
 hasPermission: () => chrome.permissions.contains({origins:['http://127.0.0.1/*']}),
 browserStatus: async (target, login) => {
  const {enabled: autoLoginEnabled} = await autoLogin.status();
  const report = {extensionVersion: VERSION, selection: target.selection, tabId: target.tab?.id ?? null, autoLoginEnabled};
  if(globalThis.mdyDesktopIdentity){
    try{return {...report,browserVersion:globalThis.mdyDesktopIdentity.browserVersion,...await (login?globalThis.mdyDesktopIdentity.connect(true):globalThis.mdyDesktopIdentity.inspect())};}
    catch(error){return {...report,accountId:globalThis.mdyDesktopIdentity.id,verified:false,session:'verification_failed',message:error.message};}
  }
  if (!target.tab) return {...report, session: 'no_target'};
  const tab = target.tab;
  const action = login ? await autoLogin.onPage(tab) : null;
  let session = await inspectLogin(tab);
  // The site's submit handler signs in asynchronously. A submitted form is not proof of a session.
  if (action === 'attempted') {
   for (let attempt = 0; session === 'logged_out' && attempt < 8; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    session = await inspectLogin(tab);
   }
  }
  return {...report, session, ...(login ? {loginAction: action} : {})};
 },
 run: (command,config,guard) => executor.run({...command,tabId:config.tabId},guard),
 identity: mcpIdentity
});
let checkingPairing=false,pairTimer;
async function finishPairing(){
 if(checkingPairing)return;
 checkingPairing=true;
 clearTimeout(pairTimer);
 try{
  const {mcpPairingPending:pending}=await chrome.storage.local.get('mcpPairingPending');
  if(!pending)return;
  const current=async()=>(await chrome.storage.local.get('mcpPairingPending')).mcpPairingPending?.id===pending.id;
  try{
   if(!await chrome.permissions.contains({origins:['http://127.0.0.1/*']}))fail('BROWSER_PERMISSION_DENIED','浏览器已撤销本机连接授权。');
   const connection=await claimPairing(pending);
   if(!await current())return;
   if(!connection){pairTimer=setTimeout(finishPairing,1500);return;}
   await chrome.storage.local.set({mcpConnection:connection,mcpPairingPending:null});
  }catch(error){
   if(!await current())return;
   if(!error.code&&pending.expires>Date.now()){pairTimer=setTimeout(finishPairing,3000);return;}
   await chrome.storage.local.set({mcpPairingPending:null,mcpBridgeStatus:{state:'error',code:error.code||'PAIRING_EXPIRED',message:error.message,at:Date.now()}});
  }
 }finally{checkingPairing=false;}
}
chrome.runtime.onStartup?.addListener(async () => {
 await finishPairing();
 await mcpBridge.tick();
});
resumeMcp=()=>{void finishPairing();void mcpBridge.tick();};
chrome.alarms?.onAlarm.addListener(a=>{if(a.name==='xutu-mcp'){void finishPairing();void mcpBridge.tick();}});
chrome.alarms?.create('xutu-mcp',{periodInMinutes:0.5});
chrome.storage.onChanged?.addListener(async(c,area)=>{if(area!=='local')return;if(c.mcpPairingPending?.newValue)void finishPairing();if(c.mcpConnection){await mcpBridge.reset();await mcpBridge.tick();}});

}
