function loginName(account){return account?.name||account?.account||'登录计划站';}

cards.set('accounts',async()=>{
  const list=el('div');list.className='account-list';$('body').append(list);
  const accounts=await api('accounts');if(!list.isConnected)return;
  for(const account of accounts){
    const current=account.id===state?.id, row=el('div'),name=el('span',loginName(account));
    row.className='account-row';name.className='identity';name.title=account.account||name.textContent;
    row.append(name);
    const enter=actionButton('进入',async()=>{
      if(current)await api(account.identity?.verified?'dismiss':'panel',account.identity?.verified?undefined:'login');
      else await api('openAccountWindow',account.id);
    });
    const logout=actionButton('登出',async()=>{await api('logout',account.id);if(current)await show('accounts');});
    logout.disabled=true;
    const reflect=({verified})=>{if(row.isConnected)logout.disabled=!verified;};
    row.append(enter,logout);
    list.append(row);
    if(account.identity)reflect(account.identity);else void api('accountRowState',account.id).then(reflect,()=>reflect({}));
  }
  button('新增',()=>api('newAccount'),true);
});

cards.set('login',async()=>{
  const marker=el('span');$('body').append(marker);
  const mine=(await api('accounts')).find(account=>account.id===state?.id);
  if(!marker.isConnected)return;marker.remove();
  const user=input('登录账号',mine?.account||'');user.readOnly=!!mine?.account;user.autocomplete='username';
  const pass=input('密码','','password');pass.autocomplete='current-password';
  const submit=button('登录',async()=>{
    const password=pass.value;pass.value='';
    const result=await api('signIn',{account:user.value.trim(),password,remember:true});
    if(submit.isConnected){await api('panel','accounts');if(!result.remembered)status('已登录，未能保存密码');}
  },true);
  pass.onkeydown=e=>{if(e.key==='Enter')submit.click();};
});