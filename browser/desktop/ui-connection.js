const sessionLabels=new Map();
const currentSessions=new Map(),inProgress=new Set();
let applyingScope=null;
const apiLabels={unconfigured:'未配置',available:'令牌可用',unauthorized:'令牌无效或已过期',forbidden:'权限不足',unavailable:'验证失败',locked:'无法解锁'};
const apiNotices={saved:'令牌已加密保存。',removed:'已移除本机令牌，未在网站撤销。',invalid:'请粘贴完整令牌，不要加 Bearer 前缀。',
  available:'令牌可用。',unauthorized:'令牌无效或已过期。',forbidden:'令牌没有读取权限。',unavailable:'未能验证，请稍后重试。',
  locked:'无法解锁本机令牌，可重新保存或移除。',storage:'无法写入本机凭据。',busy:'正在验证，请稍后重试。',changed:'本机配置已变更，请重试。',unconfigured:'尚未保存令牌。'};
window.desk.onHidden(()=>{for(const input of document.querySelectorAll('.official-api input'))input.value='';});
window.desk.onOfficialPrepared?.(()=>document.querySelector('.official-api-current')?.dispatchEvent(new Event('official-prepared')));
const issuanceNotices={saved:'新令牌已加密保存；未撤销网站上的旧令牌。',cancelled:'未生成令牌。',not_pending:'请求已过期或不再可用。',
  identity_changed:'账号会话已变化，未提交请求。',rejected:'官网未授权生成。',busy:'本机凭据正在处理，未提交请求。',
  storage_failed:'无法保存令牌；如已提交，请先去官网核对。',uncaptured:'官网可能已生成令牌，但未保存到本机。请先去官网核对。',
  unknown:'官网生成结果未知。请先去官网核对，不要重复生成。',acknowledged:'已解除拦截。如需生成，请重新发起请求。'};

function officialApiRow(account,current){
  const item=el('details'),summary=el('summary'),badge=el('span','读取中…'),chevron=el('span','›');
  item.className='official-api';badge.className='official-api-state';chevron.className='official-api-arrow';chevron.setAttribute('aria-hidden','true');
  if(current)item.classList.add('official-api-current');
  summary.append(el('span','官方 API'),badge,chevron);
  const content=el('div');content.className='official-api-content';
  const label=el('label','个人访问令牌'),field=el('input');
  label.hidden=!current;
  field.type='password';field.autocomplete='off';field.spellcheck=false;field.maxLength=4096;field.placeholder='粘贴令牌';label.append(field);
  const hint=el('p','显示上次只读验证结果；不核验账号归属或确切到期日。');
  const notice=el('p');notice.className='official-api-notice';notice.setAttribute('role','status');
  const controls=el('div');controls.className='official-api-actions';
  const get=el('button','获取令牌'),save=el('button','验证并保存'),test=el('button','重新验证'),remove=el('button','仅移除本机令牌');
  const approve=el('button','查看生成请求'),ack=el('button','已核对官网'),purpose=el('p');
  let configured=false,busy=true,generation;
  function refresh(){
    field.disabled=busy;save.disabled=busy||!field.value.trim();test.disabled=remove.disabled=busy;
    save.hidden=!current;test.hidden=remove.hidden=!current||!configured;
    approve.hidden=!generation?.pending;ack.hidden=!['unknown','uncaptured','storage_failed'].includes(generation?.lastOutcome);
    approve.disabled=ack.disabled=busy||!!generation?.busy;
    purpose.textContent=generation?.pending?'待确认：'+generation.pending.purpose:!ack.hidden?'上次生成需先在官网核对。':'';
    purpose.hidden=!purpose.textContent;
  }
  function render(result){
    configured=result.configured;generation=result.generation;badge.textContent=generation?.pending?'待确认生成':apiLabels[result.check]||'状态未知';
    hint.textContent=result.provenance==='verified_session'?'由已核验的网页会话生成；未独立核验令牌归属或到期日。':'显示上次只读验证结果；不核验账号归属或确切到期日。';
  }
  async function loadInfo(){render(await api('officialApiInfo',account.id));}
  async function generationAction(op,value){
    if(busy)return;
    busy=true;refresh();
    try{const result=await api(op,value);notice.textContent=issuanceNotices[result.outcome]||'未能完成，请核对网站会话。';await loadInfo();}
    catch{notice.textContent='未能读取请求状态，请重新打开连接弹层。';}
    finally{busy=false;refresh();}
  }
  approve.onclick=()=>generationAction('officialApiApprove',generation?.pending?.id);
  ack.onclick=()=>generationAction('officialApiAcknowledge');
  item.addEventListener('official-prepared',()=>{if(!busy)void loadInfo().then(refresh,()=>{});});
  async function run(op,params){
    if(busy)return;
    busy=true;notice.textContent=op==='officialApiRemove'?'':'正在只读验证…';refresh();
    try{const result=await api(op,params);notice.textContent=apiNotices[result.outcome]||'未能完成操作。';await loadInfo();}
    catch{notice.textContent='未能完成操作，请重试。';}
    finally{busy=false;refresh();}
  }
  get.hidden=!current;
  get.onclick=async()=>{
    get.disabled=true;
    try{await api('officialApiOpen',account.id);}catch{notice.textContent='无法打开官方 API 页面。';}
    finally{get.disabled=false;}
  };
  save.onclick=()=>{
    const token=field.value.trim();if(!token||busy)return;
    field.value='';void run('officialApiSave',{id:account.id,token});
  };
  test.onclick=()=>run('officialApiTest',account.id);
  remove.onclick=()=>run('officialApiRemove',account.id);
  field.oninput=refresh;
  field.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();save.click();}};
  item.ontoggle=()=>{if(!item.open){field.value='';refresh();}};
  controls.append(save,get,test,remove,approve,ack);
  content.append(purpose,label,controls,notice,hint);
  if(!current)content.append(el('p','请在对应账号窗口管理令牌。'));
  item.append(summary,content);
  refresh();
  void loadInfo().catch(()=>{badge.textContent='状态未知';}).finally(()=>{busy=false;refresh();});
  return item;
}

cards.set('connect',async()=>{
  const list=el('div');list.className='account-list';$('body').append(list);
  const [accounts,granted]=await Promise.all([api('accounts'),api('accessIds')]);
  if(!list.isConnected)return;
  const choices=[];
  for(const account of accounts){
    const row=el('label'), name=el('span',loginName(account)||account.name), badge=el('span');
    row.className='scope-row';name.className='identity';badge.className='scope-state';
    const selector=el('input');selector.type='checkbox';
    selector.checked=accounts.length===1 || (choicesById.get(account.id)??(granted.length?granted.includes(account.id):account.id===state.id));
    selector.hidden=accounts.length===1;selector.disabled=accounts.length===1;
    const login=actionButton('登录并核验',async()=>{
      inProgress.add(account.id);refresh();
      try{
        const result=await api('connectLogin',account.id);
        currentSessions.set(account.id,result);sessionLabels.delete(account.id);
        if(list.isConnected)status(result.verified?'已核验 · '+result.actor:result.message);
      }finally{inProgress.delete(account.id);refresh();}
    });
    const controls=el('div');controls.className='scope-session';controls.append(badge,login);
    choices.push({id:account.id,selector,badge,login,saved:account.saved&&!account.locked});
    selector.onchange=()=>{choicesById.set(account.id,selector.checked);refresh();};
    row.append(selector,name);list.append(row,controls,officialApiRow(account,account.id===state?.id));
  }
  let activeIds=granted;
  const action=button('连接',async()=>{
    if(applyingScope)return;
    const ids=choices.filter(c=>c.selector.checked).map(c=>c.id);
    applyingScope=api('connect',ids);
    const operation=applyingScope;refresh();
    try{
      const result=await operation;
      activeIds=ids;sessionLabels.clear();currentSessions.clear();
      for(const session of result.sessions)sessionLabels.set(session.id,session.state);
      await inspectConnected();
      if(!result.registered&&ids.length&&list.isConnected)status(result.message);
    }finally{applyingScope=null;refresh();}
  },true);
  function refresh(){
    const any=choices.some(c=>c.selector.checked);
    for(const {id,selector,badge,login,saved} of choices){
      const info=currentSessions.get(id),active=activeIds.includes(id);
      selector.disabled=!!applyingScope||accounts.length===1;
      badge.textContent=inProgress.has(id)?'正在登录并核验…':applyingScope&&selector.checked?'连接中…':active?(info?.verified?'已核验 · '+info.actor:info?.message||sessionLabels.get(id)||'已授权'):'未连接';
      login.hidden=!active||!saved||info?.verified===true||info?.session==='manual_verification';
      login.disabled=!!applyingScope||inProgress.has(id);
    }
    action.textContent=applyingScope?'连接中…':any?'连接':'断开连接';
    action.disabled=!!applyingScope||(!any&&!activeIds.length);
  }
  async function inspectConnected(){
    await Promise.all(choices.filter(({id})=>activeIds.includes(id)&&!inProgress.has(id)).map(async ({id})=>{
      try{const result=await api('connectSession',id);if(!inProgress.has(id)&&activeIds.includes(id))currentSessions.set(id,result);}
      catch{/* The current scope may have changed in another window. */}
      if(list.isConnected)refresh();
    }));
  }
  button('复制 AI 连接配置',async()=>status(await api('copyConfig')));
  refresh();
  if(applyingScope){
    try{await applyingScope;}catch{}
    if(list.isConnected){activeIds=await api('accessIds');refresh();}
  }
  void inspectConnected();
});
