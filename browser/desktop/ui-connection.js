const tokenStates={unconfigured:'未配置',available:'有效',unauthorized:'无效或过期',forbidden:'权限不足',unavailable:'验证失败',locked:'无法读取'};
window.desk.onHidden(()=>{const field=document.querySelector('.connection-token');if(field)field.value='';});
window.desk.onIdentityChanged?.(()=>{if(section==='connect'&&!document.querySelector('.connection-token')?.value)void work(()=>show('connect'));});
cards.set('connect',async()=>{
  const area=el('div');area.className='connection-main';$('body').append(area);
  const [accounts,granted]=await Promise.all([api('accounts'),api('accessIds')]);
  if(!area.isConnected)return;
  const mine=accounts.find(a=>a.id===state?.id),verified=mine?.identity?.verified===true;
  const connected=verified&&granted.includes(mine.id);
  const heading=el('div');heading.className='connection-heading';
  const name=el('strong',loginName(mine)),badge=el('span',connected?'MCP 已连接':verified?'MCP 未连接':'未登录');
  name.className='identity';badge.className='scope-state';heading.append(name,badge);area.append(heading);
  if(!verified)return;
  const label=el('label','API 令牌'),field=el('input');
  field.className='connection-token';field.type='password';field.autocomplete='off';field.spellcheck=false;field.maxLength=4096;label.append(field);
  const statusLine=el('p');statusLine.setAttribute('role','status');
  function render(info){field.placeholder=info.configured?'已保存':'粘贴令牌';statusLine.textContent='API '+(tokenStates[info.check]||'状态未知');}
  const verify=actionButton('验证',async()=>{
    const token=field.value.trim();field.value='';statusLine.textContent='正在验证…';
    try{
      const info=await api('officialApiVerify',{id:mine.id,token});render(info);
      if(!['available','saved'].includes(info.outcome))statusLine.textContent=tokenStates[info.outcome]||'未能验证';
    }catch{statusLine.textContent='未能验证';}
  },true);
  verify.setAttribute('aria-label','验证并连接 API');
  verify.title='验证令牌，并允许将它用于此账号的官方 API。留空复验已保存的令牌。';
  field.onkeydown=event=>{if(event.key==='Enter')verify.click();};
  area.append(label,verify,statusLine);
  if(!connected)area.append(actionButton('连接',async()=>{
    const result=await api('connect',[...new Set([...granted,mine.id])]);
    if(area.isConnected){await show('connect');if(!result.registered)status(result.message);}
  }));
  try{const info=await api('officialApiInfo',mine.id);if(!verify.disabled)render(info);}catch{if(!verify.disabled)statusLine.textContent='API 状态未知';}
});