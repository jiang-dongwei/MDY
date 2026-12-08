const tokenStates={unconfigured:'未配置',available:'有效',unauthorized:'无效或过期',forbidden:'权限不足',unavailable:'验证失败',locked:'无法读取'};
window.desk.onHidden(()=>{const field=document.querySelector('.connection-token');if(field)field.value='';});
window.desk.onIdentityChanged?.(()=>{if(section==='connect'&&!document.querySelector('.connection-token')?.value)void work(()=>show('connect'));});
cards.set('connect',async()=>{
  const list=el('div');list.className='account-list';$('body').append(list);
  const [accounts,granted]=await Promise.all([api('accounts'),api('accessIds')]);
  if(!list.isConnected)return;
  for(const account of accounts){
    const row=el('div'),heading=el('div'),controls=el('div');row.className='connection-account';heading.className='connection-heading';controls.className='connection-actions';
    const name=el('strong',loginName(account)),badge=el('span','核验中…');name.className='identity';badge.className='scope-state';
    heading.append(name,badge);
    const settings=actionButton('设置',()=>api('connectionSettings',account.id));
    let completed=false;
    const connect=actionButton('一键连接',async()=>{
      try{
        const result=await api('connectOne',account.id);completed=true;badge.textContent=result.registered?'已连接':'已授权';
        copy.hidden=result.registered;
        status(result.registered?'':result.message);
      }catch(error){copy.hidden=false;throw error;}
    },true);
    const copy=actionButton('复制连接配置',async()=>status(await api('copyConfig')));copy.hidden=true;
    controls.append(settings,connect,copy);row.append(heading,controls);list.append(row);
    const showState=({verified})=>{
      if(!row.isConnected||completed)return;
      badge.textContent=verified?(granted.includes(account.id)?'已连接':'未连接'):'未登录';
    };
    if(account.identity)showState(account.identity);else void api('accountRowState',account.id).then(showState,()=>showState({}));
  }
});
cards.set('apiSettings',async()=>{
  const area=el('div');area.className='connection-main';$('body').append(area);
  const accounts=await api('accounts');
  if(!area.isConnected)return;
  const mine=accounts.find(a=>a.id===state?.id),verified=mine?.identity?.verified===true;
  const heading=el('div');heading.className='connection-heading';
  const name=el('strong',loginName(mine)),badge=el('span',verified?'已核验':'未登录');
  name.className='identity';badge.className='scope-state';heading.append(name,badge);area.append(heading);
  if(!verified){area.append(actionButton('登录',()=>api('panel','login')));return;}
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
  try{const info=await api('officialApiInfo',mine.id);if(!verify.disabled)render(info);}catch{if(!verify.disabled)statusLine.textContent='API 状态未知';}
});