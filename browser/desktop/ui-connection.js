const sessionLabels=new Map();
const currentSessions=new Map(),inProgress=new Set();
let applyingScope=null;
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
    row.append(selector,name);list.append(row,controls);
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
