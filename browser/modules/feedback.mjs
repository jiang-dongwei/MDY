import {randomUUID} from 'node:crypto';
import {issueClient} from '../desktop/github.mjs';
import {automaticFeedback} from './auto-feedback.mjs';
import {object} from './domains.mjs';
import {authMissing,connectIssues,destination,findIssue,hash,issueDraftUrl,issueState,marker,postIssue,publicIssueRead} from './issue-delivery.mjs';

const ttl=10*60000;
const fields=Object.freeze({title:120,body:3200});
const idSchema={type:'string',pattern:'^[0-9a-f-]{36}$'};
export const feedbackTool={name:'mdy_feedback',description:'向 MDY 的公开 GitHub Issues 反馈。只能使用用户为公开反馈提供或明确授权的文字，不带入计划数据、日志、网页、账号或凭据。prepare 仅生成本地预览；逐字展示标题、正文和目的地后，只有当用户在当前对话明确同意公开发布才可 submit。status 读取自动反馈状态（只能在浏览器关闭或开启）；check 只核对原草稿的结果。',
  inputSchema:{oneOf:[object({action:{const:'status'}},['action']),
    object({action:{const:'prepare'},title:{type:'string',minLength:1,maxLength:fields.title},body:{type:'string',minLength:1,maxLength:fields.body}},['action','title','body']),
    object({action:{const:'submit'},draftId:idSchema,approval:{enum:['1','确认公开发布']}},['action','draftId','approval']),
    object({action:{const:'check'},draftId:idSchema},['action','draftId'])]}};

function clean(value,field){
  if(typeof value!=='string'||!value.trim()||value.trim().length>fields[field]||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))throw Error('请填写有效的反馈标题和正文（标题最多 120 字，正文最多 3200 字）');
  if(field==='title'&&/[\r\n]/.test(value))throw Error('反馈标题只允许一行');
  if(/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|github_pat_|gh[pousr]_|sk-(?:proj-)?[\w-]{12,}|bearer\s+[^\s]{8,}|(?:密码|password|(?:api|access|client|bridge)[_ -]?(?:key|token)|secret)\s*[:=：]\s*\S|<!--\s*mdy-(?:manual|auto):)/i.test(value))throw Error('反馈疑似包含凭据或内部回执标记，请移除后重新预览');
  return value.replace(/\r\n?/g,'\n').trim();
}

const output=(id,row)=>({draftId:id,status:row.status==='sending'?'unknown':row.status,...(row.url?{url:row.url}:{}),
  ...(row.status==='sending'||row.status==='unknown'?{message:'结果尚未确认；用原草稿编号核对，不要重复提交。'}:{}),
  ...(row.status==='form_ready'?{message:'尚未发布。请在 GitHub 的可编辑表单中再次核对并手动提交；不要重复打开并提交。'}:{}),
  ...(row.status==='rejected'?{message:'GitHub 拒绝了写入。请检查仓库 Issue 权限；如需重试，重新预览和确认。'}:{})});

export function manualFeedback({store=issueState,connect=()=>issueClient('manual'),publicRead=publicIssueRead,now=Date.now}={}){
  const get=(state,id,scope)=>{
    const row=state.manual?.[id];
    if(!row||row.scope!==scope)throw Error('未找到当前面板或连接的反馈草稿');
    return row;
  };
  async function complete(id,row,receipt){
    return store.update(state=>{
      const current=get(state,id,row.scope);
      if(current.status==='published')return output(id,current);
      Object.assign(current,receipt);
      delete current.body;delete current.title;
      return output(id,current);
    });
  }
  async function prepare(args,scope){
    const title=clean(args.title,'title'),text=clean(args.body,'body'),key=hash(JSON.stringify([title,text]));
    return store.update(state=>{
      const rows=state.manual??={};
      for(const [id,row] of Object.entries(rows)){
        if((row.status==='prepared'&&row.expires<=now())||row.status==='rejected')delete rows[id];
      }
      // Pending external writes remain tombstoned across app restarts and across tools.
      const entry=Object.entries(rows).find(([,row])=>row.key===key&&row.status!=='prepared');
      if(entry){const [id,row]=entry;return row.scope===scope?output(id,row):{status:row.status==='published'?'published':'unknown',...(row.url?{url:row.url}:{}),message:'相同内容已由另一个窗口或连接处理，请在那里核对。'};}
      const existing=Object.entries(rows).find(([,row])=>row.key===key&&row.scope===scope);
      if(!existing&&Object.values(rows).filter(row=>row.status==='prepared').length>=30)throw Error('本地反馈草稿过多，请待已有草稿过期后再试');
      const id=existing?.[0]||randomUUID();
      const body=text+'\n\n'+marker('manual',id),expires=now()+ttl;
      rows[id]={status:'prepared',scope,key,title,body,expires};
      return {status:'prepared',draftId:id,title,body,destination,public:true,expiresAt:new Date(expires).toISOString(),menu:'1＝确认将以上标题和正文发布到公开 GitHub；2＝取消（不提交）'};
    });
  }
  async function check(id,scope){
    const row=get(store.load(),id,scope);
    if(!['sending','unknown','form_ready'].includes(row.status))return output(id,row);
    try{
      const api=await connectIssues(connect).catch(e=>{if(authMissing(e))return publicRead;throw e;}),tag=marker('manual',id);
      const url=await findIssue(api,tag,r=>{
        const text=r.body.slice(0,-tag.length-2);
        return hash(JSON.stringify([r.title,text]))===row.key;
      },row.started-60000);
      if(url)return complete(id,row,{status:'published',url,source:'readback'});
    }catch{}
    return output(id,get(store.load(),id,scope));
  }
  async function submit(id,approval,scope){
    if(!['1','确认公开发布'].includes(approval))throw Error('需要对当前公开反馈预览的明确确认');
    const {row,claimed}=await store.update(state=>{
      const row=get(state,id,scope);
      if(row.status!=='prepared')return {row};
      if(row.expires<=now())throw Error('预览已过期，请重新预览');
      const rival=Object.values(state.manual).find(x=>x.key===row.key&&x.status!=='prepared');
      if(rival)return {row:rival};
      row.status='sending';row.started=now();
      const payload={...row};delete row.title;delete row.body;
      return {row:payload,claimed:true};
    });
    if(!claimed)return output(id,row);
    let result;
    try{
      const api=await connectIssues(connect);
      result=await postIssue(api,{title:row.title,body:row.body});
    }catch(e){result={status:authMissing(e)?'auth_required':'rejected'};}
    if(result.status!=='auth_required')return complete(id,row,result);
    const url=issueDraftUrl(row);
    const draftUrl=url.length<=7500?url:destination+'/new';
    const receipt=await complete(id,row,{status:'form_ready'});
    return {...receipt,editableFormUrl:draftUrl,...(draftUrl===url?{}:{title:row.title,body:row.body,message:receipt.message+' 内容太长，请将预览手动填入表单。'})};
  }
  return {prepare,submit,check};
}

export const feedback=manualFeedback(),autoFeedback=automaticFeedback();
export async function feedbackRequest(scope,args,manual=feedback,automatic=autoFeedback){
  const keys={status:['action'],prepare:['action','title','body'],submit:['action','draftId','approval'],check:['action','draftId']};
  if(!args||!Object.hasOwn(keys,args.action)||Object.keys(args).some(k=>!keys[args.action].includes(k)))throw Error('未知反馈操作或多余的参数');
  if(args.action==='status')return automatic.status();
  if(args.action==='prepare')return manual.prepare(args,scope);
  if(typeof args.draftId!=='string'||!/^[0-9a-f-]{36}$/.test(args.draftId))throw Error('反馈草稿编号无效');
  return args.action==='submit'?manual.submit(args.draftId,args.approval,scope):manual.check(args.draftId,scope);
}