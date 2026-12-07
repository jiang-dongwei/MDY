function loginName(account){return account?.name||account?.account||'登录计划站';}

cards.set('accounts',async()=>{
  const list=el('div');list.className='account-list';$('body').append(list);
  const accounts=await api('accounts');if(!list.isConnected)return;
  for(const account of accounts){
    const current=account.id===state?.id, row=el('div'),name=el('span',loginName(account));
    row.className='account-row';name.className='identity';name.title=account.account||name.textContent;
    row.append(name);
    if(current){
      if(account.identity?.verified){const mark=el('span','✓');mark.className='current-account';mark.setAttribute('aria-label','已选中');row.append(mark);}
      row.append(actionButton(account.account?'登录设置':'登录',()=>api('panel','login')));
    }else row.append(actionButton('打开',async()=>{await api('openAccountWindow',account.id);await api('dismiss');}));
    list.append(row);
  }
  button('添加账号',()=>api('newAccount'),true);
});

cards.set('login',async()=>{
  const marker=el('span');$('body').append(marker);
  const mine=(await api('accounts')).find(account=>account.id===state?.id);
  if(!marker.isConnected)return;marker.remove();
  const user=input('登录账号',mine?.account||'');user.readOnly=!!mine?.account;user.autocomplete='username';
  const pass=input('密码','','password');pass.autocomplete='current-password';
  const remember=check('自动记住密码',true);
  const submit=button('登录计划站',async()=>{
    const password=pass.value;pass.value='';
    const result=await api('signIn',{account:user.value.trim(),password,remember:remember.checked});
    if(submit.isConnected){await api('panel','connect');if(remember.checked&&!result.remembered)status('已登录，未能保存密码');}
  },true);
  pass.onkeydown=e=>{if(e.key==='Enter')submit.click();};
  button('在网页登录',()=>api('webLogin'));
  if(mine?.saved)button('忘记本机密码',async()=>{await api('forgetLogin');await show('login');status('已移除本机密码，网页会话保持不变');});
});