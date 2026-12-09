const tokenStates={unconfigured:'未配置',available:'有效',unauthorized:'无效或过期',forbidden:'权限不足',unavailable:'验证失败',locked:'无法读取',changed:'账号或令牌已变化，请重新核对'};
// Unsubmitted text stays masked and in this renderer only; submission clears it.
const connectionDrafts=new Map();
cards.set('connect',async()=>{
  const list=el('div'),footer=el('div');list.className='connection-list';footer.className='connection-footer';
  $('body').append(list,footer);
  const [accounts,granted]=await Promise.all([api('accounts'),api('accessIds')]);
  if(!list.isConnected)return;
  let opened,choices,retry;
  const scoped=new Set(granted),badges=new Map(),outcomes=new Map();
  const copy=actionButton('复制连接配置',async()=>status(await api('copyConfig')));copy.hidden=true;
  const connect=actionButton('一键连接',async()=>{
    const selected=choices?[...choices.querySelectorAll('input:checked')].map(box=>box.value):retry;
    if(choices&&!selected.length){status('请选择要连接的账号');return;}
    try{
      const result=await api('connect',selected);
      if(!list.isConnected)return;
      if(result.choices){
        choices=el('fieldset');choices.className='connection-choices';choices.append(el('legend','选择要连接的账号'));
        for(const account of accounts.filter(a=>result.choices.includes(a.id))){
          const line=el('label'),box=el('input');box.type='checkbox';box.value=account.id;
          line.append(box,document.createTextNode(loginName(account)));choices.append(line);
        }
        const cancel=actionButton('取消选择',()=>{choices.remove();choices=undefined;status('');});
        choices.append(cancel);list.prepend(choices);list.scrollTop=0;
        choices.querySelector('input')?.focus();return;
      }
      choices?.remove();choices=undefined;
      for(const row of result.rows){
        outcomes.set(row.id,row.connected);
        const badge=badges.get(row.id);
        if(badge){badge.textContent=row.connected?'工作区已连接':'未连接';badge.title=row.message||badge.textContent;}
      }
      retry=[...outcomes].filter(([,ok])=>!ok).map(([id])=>id);
      const failed=retry.length,ok=outcomes.size-failed;
      if(!failed)retry=undefined;
      copy.hidden=result.registered||!ok;
      connect.textContent=failed?'重试未连接账号':'一键连接';
      const details=result.rows.filter(r=>!r.connected).map(r=>`${loginName(accounts.find(a=>a.id===r.id))}：${r.message}`).join('；');
      status(`本次工作区已连接 ${ok} 个${failed?`，未连接 ${failed} 个。${details}`:''}${!result.registered&&ok?'；客户端未确认注册：'+result.message:''}`);
    }catch(error){copy.hidden=false;throw error;}
  },true);
  footer.append(connect,actionButton('复制提示词',async()=>status(await api('copyConnectionPrompt'))),copy);
  const named=accounts.filter(account=>account.account);
  if(!named.length){list.append(el('p','请先从「账号」登录计划站。'));connect.disabled=true;}
  for(const account of named){
    const row=el('div'),heading=el('div'),area=el('div');
    row.className='connection-account';heading.className='connection-heading';area.className='connection-main';area.hidden=true;
    const name=el('strong',loginName(account)),badge=el('span','检查中…');name.className='identity';badge.className='scope-state';
    badges.set(account.id,badge);
    const settings=el('button','设置');area.id='connection-settings-'+account.id;
    settings.setAttribute('aria-controls',area.id);settings.setAttribute('aria-expanded','false');
    const label=el('label','API 令牌'),field=el('input');
    field.className='connection-token';field.type='password';field.autocomplete='off';field.spellcheck=false;field.maxLength=4096;
    field.value=connectionDrafts.get(account.id)||'';label.append(field);
    field.oninput=()=>{if(field.value)connectionDrafts.set(account.id,field.value);else connectionDrafts.delete(account.id);};
    const statusLine=el('p');statusLine.setAttribute('role','status');let revision=0;
    const render=info=>{field.placeholder=info.configured?'已保存':'粘贴令牌';statusLine.textContent='API '+(tokenStates[info.check]||'状态未知');};
    const verify=actionButton('验证',async()=>{
      const token=field.value.trim();field.value='';connectionDrafts.delete(account.id);revision++;statusLine.textContent='正在验证…';
      try{
        const info=await api('officialApiVerify',{id:account.id,token});render(info);
        if(!['available','saved'].includes(info.outcome))statusLine.textContent=tokenStates[info.outcome]||'未能验证';
      }catch(error){statusLine.textContent=error.message.replace(/^Error invoking remote method.*?Error: /,'');}
    },true);
    verify.setAttribute('aria-label','验证或重查 API');
    verify.title='验证令牌，仅用于此账号的官方 API；留空复查已保存的令牌。';
    field.onkeydown=event=>{if(event.key==='Enter')verify.click();};
    area.append(label,verify,statusLine);
    const unset=()=>{settings.setAttribute('aria-expanded','false');area.hidden=true;};
    settings.onclick=()=>work(async()=>{
      if(opened===unset){unset();opened=undefined;return;}
      opened?.();opened=unset;area.hidden=false;settings.setAttribute('aria-expanded','true');
      const current=++revision;
      try{const info=await api('officialApiInfo',account.id);if(revision===current&&!verify.disabled)render(info);}
      catch{if(revision===current&&!verify.disabled)statusLine.textContent='API 状态未知';}
    });
    heading.append(name,badge,settings);row.append(heading,area);list.append(row);
    const reflect=text=>{if(row.isConnected&&!outcomes.has(account.id))badge.textContent=text;};
    if(scoped.has(account.id))void api('workspaceVerified',account.id).then(ok=>reflect(ok?'工作区已连接':'未连接'),()=>reflect('未连接'));
    else reflect('未连接');
  }
});