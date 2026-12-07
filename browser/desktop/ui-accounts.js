function loginName(account){return account?.name||account?.account||'登录计划站';}

cards.set('accounts',async()=>{
  const list=el('div');list.className='account-list';$('body').append(list);
  const accounts=await api('accounts');if(!list.isConnected)return;
  const mine=accounts.find(a=>a.id===state?.id);
  for(const account of accounts){
    const current=account.id===state?.id, row=el('div'),name=el('span',loginName(account));
    row.className='account-row';name.className='identity';name.title=account.account||name.textContent;
    row.append(name);
    if(current){
      if(account.identity?.verified)row.append(actionButton('退出',async()=>{await api('logout');await show('accounts');}));
    }else{
      const link=el('a',loginName(account));link.href='#';link.className='account-picker';
      link.onclick=event=>{event.preventDefault();void work(async()=>{await api('openAccountWindow',account.id);await api('dismiss');});};
      row.replaceChildren(link);
    }
    list.append(row);
  }
  button('登录',()=>api(mine?.identity?.verified?'newAccount':'panel',mine?.identity?.verified?undefined:'login'),true);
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