import {settings} from '../common.mjs';
import {readOps} from '../../extension/mcp-policy.js';
import {issueClient} from '../desktop/github.mjs';
import {authMissing,connectIssues,destination,findAutomaticIssue,findIssue,hash,issueState,marker,postIssue} from './issue-delivery.mjs';

const cadence=10,day=86400000,retry=300000;
const groups=new Set(['plan','schedule','node','edge','progress','review','project','group','task','records','history']);
const categories=new Map([['SERVER_NOT_CONFIRMED','readback-mismatch'],['INTERNAL_ERROR','internal-error']]);
const stateOf=s=>s.auto??={};
function publicState(s,now){
  const auto=s.auto||{};
  const current=auto.reports?.[auto.latest];
  const ready=auto.completed>=cadence;
  return {enabled:auto.enabled!==false,authorization:auto.authorization||null,cadence,completed:Math.min(cadence,auto.completed||0),destination,public:true,
    status:auto.enabled===false?'disabled':(!auto.authorization||auto.authNeeded)?'auth_required':auto.problem||
      (auto.lastAttempt&&now-auto.lastAttempt<day?'cooldown':ready?'waiting_for_signal':'monitoring'),
    ...(current?{lastReport:{status:current.status==='sending'?'unknown':current.status,...(current.url?{url:current.url}:{})}}:{})};
}

// Called only for terminal receipts accepted by the loopback bridge. The input is
// never serialized; extract fixed enum values using the command in the original preview.
export function completedOperation(job,preview){
  const command=preview?.command,operation=command?.steps?.[0],result=job?.result;
  if(job?.kind!=='execute'||job.status!=='completed'||preview?.kind!=='preview'||preview.status!=='completed'||
    preview.result?.previewJobId!==preview.id||preview.id!==job.previewJobId||command?.steps?.length!==1||
    typeof operation.op!=='string'||typeof command.requestId!=='string'||result?.requestId!==command.requestId||
    result.protocol!=='xutu.result/v1'||readOps.has(operation.op))return null;
  const group=operation.op.split('.')[0],step=result.steps?.[0];
  if(!groups.has(group)||result.steps?.length!==1||step?.id!==operation.id)return null;
  if(result.status==='success'&&step.status==='success'&&step.serverVerified===true&&step.noChange!==true)return {event:hash(command.requestId),group};
  const category=categories.get(step.code);
  if(result.status!=='success'&&step.status==='failed'&&category)return {event:hash(command.requestId),group,category};
  return null;
}

function autoDraft({group,category,version},fingerprint){
  const title=`[自动反馈] ${group} / ${category} (${version})`;
  const body=`此 Issue 由 MDY 计划站自动提交。相同故障类别已在不同操作中出现至少两次。\n\n- 操作模块：${group}\n- 故障类别：${category}\n- 浏览器版本：${version}\n\n${marker('auto',fingerprint)}`;
  return {title,body};
}

export function automaticFeedback({store=issueState,connect=issueClient,now=Date.now,version=settings.version}={}){
  const status=()=>publicState(store.load(),now());
  async function configure(change){
    return store.update(s=>{
      const auto=stateOf(s);
      if(typeof change.enabled==='boolean'&&change.enabled!==(auto.enabled!==false)){
        auto.enabled=change.enabled;auto.generation=(auto.generation||0)+1;delete auto.nextProbe;
      }
      if(Object.hasOwn(change,'authorization')){
        auto.generation=(auto.generation||0)+1;
        auto.authorization=change.authorization;delete auto.authNeeded;delete auto.problem;delete auto.nextProbe;
      }
      if(auto.enabled===false){delete auto.signals;delete auto.completed;}
      return publicState(s,now());
    });
  }
  async function record(job,preview){
    const operation=completedOperation(job,preview);
    if(!operation||store.load().auto?.enabled===false)return;
    await store.update(s=>{
      const auto=stateOf(s);
      if(auto.enabled===false||(auto.seen||[]).includes(operation.event))return;
      // Replay suppression uses local hashes only. Nothing from a receipt is sent.
      auto.seen=[...(auto.seen||[]).slice(-1999),operation.event];
      auto.completed=Math.min(cadence,(auto.completed||0)+1);
      if(!operation.category)return;
      const {group,category}=operation,signature=JSON.stringify([group,category,version]),id=hash(signature);
      if(auto.reports?.[id])return;
      const signals=auto.signals??={};
      for(const [key,signal] of Object.entries(signals))if(signal.version!==version||now()-signal.last>7*day)delete signals[key];
      const previous=signals[id];
      signals[id]={group,category,version,count:Math.min(2,(previous?.count||0)+1),last:now()};
    });
  }
  const valid=signal=>groups.has(signal.group)&&[...categories.values()].includes(signal.category)&&signal.version===version&&/^\d+\.\d+\.\d+$/.test(signal.version);
  function eligible(a){
    if(!['cli','token'].includes(a?.authorization)||a.enabled===false||a.nextProbe>now())return undefined;
    const latest=a.reports?.[a.latest];
    if(latest&&['sending','unknown'].includes(latest.status)&&now()-latest.started<day)return {id:a.latest,report:latest};
    if(a.completed<cadence||a.completed===undefined||a.lastAttempt&&now()-a.lastAttempt<day)return undefined;
    const signal=Object.entries(a.signals||{}).find(([id,s])=>s.count>=2&&now()-s.last<7*day&&valid(s)&&id===hash(JSON.stringify([s.group,s.category,s.version]))&&!a.reports?.[id]);
    if(signal)return {id:signal[0],signal:signal[1]};
  }
  async function flush(){
    if(!eligible(store.load().auto))return status();
    const lease=await store.update(s=>{
      const a=stateOf(s),work=eligible(a);
      if(!work)return null;
      a.nextProbe=now()+retry;
      return {...work,authorization:a.authorization,generation:a.generation};
    });
    if(!lease)return status();
    const {id,report,authorization,generation}=lease;
    const tag=marker('auto',id),draft=autoDraft(report||lease.signal,id);
    let api,existing;
    try{
      api=await connectIssues(()=>connect(authorization));
      existing=report?await findIssue(api,tag,r=>r.title===draft.title&&r.body===draft.body,report.started-60000):
        await findAutomaticIssue(api,draft,tag,now()-7*day);
    }catch(e){
      return store.update(s=>{
        const a=stateOf(s);if(a.enabled!==false&&a.authorization===authorization&&a.generation===generation){a.authNeeded=authMissing(e);a.problem=a.authNeeded?'auth_required':'lookup_failed';}
        return publicState(s,now());
      });
    }
    const claimed=await store.update(s=>{
      const a=stateOf(s);
      if(a.enabled===false||a.authorization!==authorization||a.generation!==generation)return false;
      delete a.authNeeded;delete a.problem;
      const reports=a.reports??={};
      const current=reports[id];
      if(existing){reports[id]={...(current||lease.signal),started:current?.started||now(),status:'published',url:existing};a.latest=id;delete a.signals?.[id];return false;}
      if(report||current||!a.signals?.[id]||a.completed<cadence||a.lastAttempt&&now()-a.lastAttempt<day)return false;
      // Tombstone the attempt before POST. A response lost to a crash or timeout
      // will only be reconciled through GET; never retry an ambiguous write.
      a.lastAttempt=now();a.latest=id;a.completed=0;reports[id]={...lease.signal,started:now(),status:'sending'};
      delete a.signals[id];return true;
    });
    if(!claimed)return status();
    const current=store.load().auto;
    if(current.enabled===false||current.authorization!==authorization||current.generation!==generation){
      return store.update(s=>{
        const a=stateOf(s);
        if(a.reports?.[id]?.status==='sending'){
          delete a.reports[id];delete a.lastAttempt;if(a.latest===id)delete a.latest;
        }
        return publicState(s,now());
      });
    }
    const receipt=await postIssue(api,draft);
    return store.update(s=>{
      const a=stateOf(s),row=a.reports[id];
      if(row.status!=='published')Object.assign(row,receipt);
      if(['auth_required','rejected'].includes(receipt.status)){
        a.signals??={};if(a.enabled!==false)a.signals[id]=lease.signal;
        delete a.reports[id];a.problem=receipt.status;a.authNeeded=receipt.status==='auth_required';
      }
      return publicState(s,now());
    });
  }
  return {status,configure,record,flush};
}