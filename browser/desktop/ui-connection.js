const sessionLabels=new Map();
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
    choices.push({id:account.id,selector,badge});
    selector.onchange=()=>{choicesById.set(account.id,selector.checked);refresh();};
    row.append(selector,name,badge);list.append(row);
  }
  let activeIds=granted;
  const action=button('连接',async()=>{
    if(applyingScope)return;
    const ids=choices.filter(c=>c.selector.checked).map(c=>c.id);
    applyingScope=api('connect',ids);
    const operation=applyingScope;refresh();
    try{
      const result=await operation;
      activeIds=ids;sessionLabels.clear();
      for(const session of result.sessions)sessionLabels.set(session.id,session.state);
      if(!result.registered&&ids.length&&list.isConnected)status(result.message);
    }finally{applyingScope=null;refresh();}
  },true);
  function refresh(){
    const any=choices.some(c=>c.selector.checked);
    for(const {id,selector,badge} of choices){
      selector.disabled=!!applyingScope||accounts.length===1;
      badge.textContent=applyingScope&&selector.checked?'连接中…':activeIds.includes(id)?(sessionLabels.get(id)||'已授权'):'未连接';
    }
    action.textContent=applyingScope?'连接中…':any?'连接':'断开连接';
    action.disabled=!!applyingScope||(!any&&!activeIds.length);
  }
  button('复制 AI 连接配置',async()=>status(await api('copyConfig')));
  refresh();
  if(applyingScope){
    try{await applyingScope;}catch{}
    if(list.isConnected){activeIds=await api('accessIds');refresh();}
  }
});
