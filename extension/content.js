(()=>{
 if(globalThis.__xutuTerminalBridge==='4.6.2')return;globalThis.__xutuTerminalBridge='4.6.2';
 document.querySelectorAll('#xutu-theme-style,[data-xutu-component]').forEach(node=>node.remove());
 const error=code=>Object.assign(new Error(code),{code});
 async function handleMessage(m){
 if(m.kind==='businessCandidates'){
  const select=document.querySelector('select.business-assistant');
  if(select?.options?.length>1)return [...select.options].filter(o=>o.value).map(o=>o.textContent.trim().split(/[（(]/)[0].trim());
  const script=[...document.scripts].find(s=>{try{return new URL(s.src).origin===location.origin&&new URL(s.src).pathname.endsWith('/cloud.js');}catch{return false;}});
  if(!script)return [];
  const response=await fetch(script.src,{credentials:'same-origin',redirect:'error'});if(!response.ok)return [];
  const match=/['"]business-assistant['"]\s*,\s*\[([^\]]{1,2048})\]\s*,\s*['"]business['"]/.exec(await response.text());
  return match?[...match[1].matchAll(/['"]([^'"]{1,80})['"]/g)].map(m=>m[1]):[];
 }
 async function projectTodoDiagnostics(){
  if(![...document.querySelectorAll('h1,h2,h3')].some(el=>el.textContent.trim()==='项目待办'))
   return {loaded:false};
  const rows=[];
  for(const row of document.querySelectorAll('table tbody tr')){
   if(!row.getClientRects().length)continue;
   const cells=[...row.cells].map(cell=>cell.innerText.trim());
   const project=cells[1]?.match(/\bPRJ-\d+\b/)?.[0];
   if(!project||cells.length<7)continue;
   const controls=[...row.cells[6].querySelectorAll('a,button,[role=button]')].map(control=>{
    const href=control.getAttribute('href')||control.dataset.checkLink;
    const url=href?new URL(href,location.href):null;
    const stage=control.dataset.step;
    return {label:control.innerText.trim(),disabled:control.matches(':disabled,[aria-disabled=true]'),
     destination:url?.origin===location.origin ? url.pathname+url.hash.split('?')[0] : null,
     ...(control.dataset.projectTodo==='submit'&&['tasks','keys','plan'].includes(stage)?
      {submission:{stage,version:control.dataset.version}}:{}),
     ...(control.dataset.trackCheck?{qualityCheck:control.dataset.trackCheck}:{})};
   });
   rows.push({project,assignee:cells[2],item:cells[3],status:cells[4],explanation:cells[5],controls});
  }
  const script=[...document.scripts].map(el=>el.src).find(src=>{
   if(!src)return false;
   const url=new URL(src,location.href);
   return url.origin===location.origin&&url.pathname==='/workspace-ui-indexed.js';
  });
  let workflowSource={available:false};
  if(script)try{
   const response=await fetch(script,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});
   if(response.ok){
    const source=await response.text();
    const lines=source.split('\n');
    const snippets=lines.filter(line=>/dataset\.projectTodo|dataset\.trackCheck|dataset\.excludeCheck|project-todo|project-checks|task-type-review|row\.canSubmit|row\.canHandle|quality.*(?:exclude|dismiss)|(?:exclude|dismiss).*quality/i.test(line))
     .slice(0,30).map(line=>line.trim().slice(0,500));
    workflowSource={available:true,snippets};
   }
  }catch{}
  return {loaded:true,readVersion:2,rows,workflowSource};
 }
 function projectWorkflowDiagnostics(){
  const route=location.hash.match(/^#project\/([a-zA-Z0-9_-]+)\/(tasks|quality|submissions)(?:\/[^?]+)?(?:\?.*)?$/);
  if(!route)return {loaded:false};
  const [,projectId,section]=route;
  const visible=element=>element.getClientRects().length>0;
  const tables=[...document.querySelectorAll('table')].filter(visible);
  const rowValues=row=>[...row.cells].map(cell=>cell.innerText.trim());
  const types=[];
  if(section==='tasks'){
   const table=tables.find(t=>[...t.rows].slice(0,2).some(row=>{
    const fields=rowValues(row);
    return fields.includes('任务类型')&&fields.includes('已建立任务数')&&fields.includes('不需要此类型');
   }));
   if(table)for(const row of table.querySelectorAll('tbody tr')){
    if(!visible(row))continue;
    const fields=rowValues(row);
    const control=row.querySelector('input[type="checkbox"]');
    if(fields.length<4||!control)continue;
    types.push({type:fields[0],taskCount:Number(fields[1]),notRequired:control.checked,editable:!control.disabled,reason:fields[3]});
   }
  }
  const stageLabels={
   '任务建立后提交审核':'tasks',
   '任务关键节点设置后提交审核':'keys',
   '计划图完成后提交审核':'plan'
  };
  const stages=[];
  if(section==='submissions')for(const heading of document.querySelectorAll('h2,h3,h4,strong')){
   const stage=stageLabels[heading.innerText?.trim()];
   if(!stage||!visible(heading)||stages.some(item=>item.stage===stage))continue;
   let card=heading.parentElement;
   while(card&&card!==document.body&&(!/已提交|待提交|暂不可提交|已退回|提交给?/.test(card.innerText)||[...card.querySelectorAll('h2,h3,h4,strong')].filter(el=>stageLabels[el.innerText?.trim()]).length>1))card=card.parentElement;
   if(!card||card===document.body)continue;
   const status=card.innerText.split('\n').map(line=>line.trim()).find(line=>/^(已提交|待提交|暂不可提交|已退回)/.test(line))||null;
   const control=[...card.querySelectorAll('button')].find(button=>button.dataset.step===stage||/^提交[^\s]{1,8}$/.test(button.innerText.trim()));
   stages.push({stage,status,canSubmit:!!control&&!control.disabled});
  }
  return {loaded:true,readVersion:1,projectId,section,taskTypes:types,stages};
 }
 if(m.kind==='scopedAutoReview'){
  const controls=[...document.querySelectorAll('button,input[type=submit],input[type=button]')].filter(el=>
   (el.innerText??el.value??'').trim()==='提交并自动审核'&&el.getClientRects().length&&getComputedStyle(el).visibility==='visible');
  return controls.length===1&&!controls[0].matches(':disabled')&&!controls[0].closest('[inert],[aria-disabled=true],[aria-hidden=true]');
 }
 if(m.kind==='scopedPlanPage')return {planUrlValue:new URL(location.href).searchParams.get('plan'),activeTarget:{number:document.getElementById('planNumber')?.value||'',owner:document.getElementById('planOwner')?.value||''}};
 if(m.kind==='inspect'){const ids=['new','nodeSubmit','edgeSubmit','rows','planOwner','planNumber','title'];return {projectTodos:await projectTodoDiagnostics(),projectWorkflow:projectWorkflowDiagnostics(),origin:location.origin,anchors:Object.fromEntries(ids.map(id=>[id,document.querySelectorAll('#'+id).length])),planUrlValue:new URL(location.href).searchParams.get('plan'),activeTarget:{number:document.getElementById('planNumber')?.value||'',owner:document.getElementById('planOwner')?.value||''},auth:'use site.session for authoritative result'};}
 const workspaceRead=m.method==='GET' && (/^\/api\/(?:plans|work-tasks(?:\/overdue-summary)?|number-claims(?:\/options)?|records\/(?:summary|list-summary|projects|tasks|project-todos|project-codex))(?:\?[A-Za-z0-9%&=+_.~*-]*)?$/.test(m.path)||m.path==='/api/boards'||/^\/api\/commissions\/(?!(?:my-tasks|review-queue)$)[A-Za-z0-9_-]+$/.test(m.path));
 const projectTodosWrite=m.method==='POST' && ['/api/records/project-todos','/api/records/project-checks'].includes(m.path);
 const projectTypesRead=m.method==='GET' && /^\/api\/records\/(?:project-task-types|project-checks\/detail)\?id=[A-Za-z0-9%_.~*!'()-]+$/.test(m.path);
 const workspaceNodes=m.method==='GET' && /^\/api\/records\/projects\/[A-Za-z0-9_-]+\/nodes$/.test(m.path);
 const taskCompletionRead=(m.method==='GET'||m.method==='POST'&&['submit','approve','reject'].includes(m.body?.action)) && /^\/api\/records\/tasks\/[A-Za-z0-9_-]+\/completion$/.test(m.path);
 const engineeringRead=m.method==='GET'&&(/^\/api\/records\/tasks\/[A-Za-z0-9_-]+\/engineering-results(?:\?q=[A-Za-z0-9%+_.~*-]+)?$/.test(m.path)||
   /^\/api\/engineering-numbers\?kind=(?:FG|HD)&page=1&q=[A-Za-z0-9%+_.~*-]+$/.test(m.path));
 const engineeringWrite=m.method==='POST'&&/^\/api\/records\/tasks\/[A-Za-z0-9_-]+\/engineering-results$/.test(m.path)&&
   Array.isArray(m.body?.results)&&m.body.results.length>0;
 const assistantSettings=['GET','POST'].includes(m.method) && /^\/api\/plans\/[A-Za-z0-9_-]+\/collaborators$/.test(m.path);
 const workspaceWrite=m.method==='POST' && /^\/api\/(?:number-claims|records\/tasks\/[A-Za-z0-9_-]+\/project-node)$/.test(m.path);
 if(m.kind!=='api'||!assistantSettings&&!projectTodosWrite&&!projectTypesRead&&!workspaceRead&&!workspaceNodes&&!taskCompletionRead&&!engineeringRead&&!engineeringWrite&&!workspaceWrite&&!/^\/api\/(session|plans(?:\/[^/?#]+(?:\/(change|import|trash|undelete|submit|review|restore|forecast-log))?)?|records\/(?:meta|projects|tasks|requests(?:\/[^/?#]+\/review)?|link)|trash|assignees|project-groups|visibility-groups|work-tasks(?:\/update)?)$/.test(m.path))throw error('PERMISSION_DENIED');
 try{const r=await fetch(m.path,{method:m.method,credentials:'same-origin',headers:{'Content-Type':'application/json'},body:m.body?JSON.stringify(m.body):undefined,signal:AbortSignal.timeout(20000)});if(!r.ok){let detail;try{const payload=await r.json();detail=typeof payload.error==='string'?payload.error:typeof payload.message==='string'?payload.message:'';}catch{}return {ok:false,code:({400:'INVALID_SITE_DATA',401:'NOT_LOGGED_IN',403:'PERMISSION_DENIED',404:'TARGET_NOT_FOUND',409:'VERSION_CONFLICT',410:'TARGET_TRASHED'})[r.status]||'SERVER_ERROR',message:'服务器 HTTP '+r.status+(detail?'：'+detail.slice(0,500):'')};}return {ok:true,data:await r.json()};}catch{return {ok:false,code:'NETWORK_ERROR',message:'请求失败或超时；写入状态未知，先回读再处理'};}
 }
 const dispatch=m=>handleMessage(m).catch(e=>({ok:false,code:e.code||'DOM_DRIFT',message:e.message}));
 if(typeof globalThis.__mdyRegisterSiteHandler==='function'){globalThis.__mdyRegisterSiteHandler(dispatch);return;}
 chrome.runtime.onMessage.addListener((m,sender,reply)=>{if(sender.id!==chrome.runtime.id)return;dispatch(m).then(reply);return true;});
})();
