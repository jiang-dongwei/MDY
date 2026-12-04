function loginName(account){
  return account.account || (/^[a-zA-Z0-9._@-]{1,100}$/.test(account.name) ? account.name : '');
}

async function listAccounts(){
  const body=$('body'), list=el('div');
  list.className='account-list';
  body.append(list);
  const accounts=await api('accounts');
  if(!list.isConnected)return;
  for(const account of accounts){
    const name=loginName(account)||account.name, current=account.id===state.id;
    const row=el('div'), identity=el('span',name);
    row.className='account-row';identity.className='identity';identity.title=name;
    row.append(identity);
    if(current&&account.identity?.verified){
      const badge=el('span','当前');badge.className='current-account';row.append(badge);
    }else{
      row.append(actionButton(current?'核验并切换':'切换',async()=>{await api('account',account.id);await api('dismiss');}));
    }
    if(current&&!account.identity?.verified){
      const detail=el('small',account.identity?.message||'会话未核验');
      detail.className='unverified-account';identity.append(detail);
    }
    const edit=actionButton('编辑',()=>{selected=account;return show('edit');});
    edit.setAttribute('aria-label','编辑 '+name);
    row.append(edit);list.append(row);
  }
  button('＋ 添加账号',()=>show('add'),true);
}

function editAccount(account){
  const key=account?.id||'new', draft=drafts.get(key);
  const known=account?loginName(account):'';
  const user=input('账号',draft?.account??known);
  user.readOnly=!!(account?.saved&&known);
  const password=input('密码',draft?.password||'','password');
  if(account?.locked)password.placeholder='重新输入密码';
  else if(account?.saved)password.placeholder='已保存';
  const enabled=check('启动时自动登录',draft?.enabled??account?.enabled??true);
  const save=button('保存',async()=>{
    await api(account?'saveAccount':'add',{id:account?.id,account:user.value.trim(),password:password.value,enabled:enabled.checked});
    drafts.delete(key);password.value='';
    if(save.isConnected){await show('accounts');status('已保存');}
  },true);
  function refresh(){
    save.disabled=!/^[a-zA-Z0-9._@-]{1,100}$/.test(user.value.trim()) ||
      (!password.value&&(!account?.saved||account.locked));
  }
  function remember(){
    drafts.set(key,{account:user.value,password:password.value,enabled:enabled.checked});refresh();
  }
  user.oninput=password.oninput=enabled.onchange=remember;refresh();
}
cards.set('accounts',listAccounts);
cards.set('edit',()=>editAccount(selected));
cards.set('add',()=>editAccount(null));
