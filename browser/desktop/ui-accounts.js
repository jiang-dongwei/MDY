async function accountCard(key){
  if(key==='accounts'){
    const rows=await api('accounts');if(section!==key)return;
    for(const a of rows){button((a.account||a.name)+(a.id===state.id?' · 当前':'')+(a.enabled?' · 自动登录':''),async()=>{selected=a;await show('edit');});}
    button('添加账号',()=>show('add'),true);return;
  }
  if(key==='add'||key==='edit'){
    const a=key==='edit'?selected:null,draftKey=a?.id||'new',draft=drafts.get(draftKey);
    const user=input('计划站账号',draft?.account??a?.account??''),password=input('密码',draft?.password||'','password');
    if(a?.locked)password.placeholder='请重新输入此账号的密码';
    else if(a?.saved)password.placeholder='已保存，留空沿用';
    const enabled=check('启动时自动登录',draft?.enabled??a?.enabled??true);
    const remember=()=>drafts.set(draftKey,{account:user.value,password:password.value,enabled:enabled.checked});user.oninput=password.oninput=enabled.onchange=remember;
    button('保存',async()=>{await api(a?'saveAccount':'add',{id:a?.id,account:user.value,password:password.value,enabled:enabled.checked});drafts.delete(draftKey);password.value='';await show('accounts');status('已保存');},true);
    if(a&&a.id!==state.id)button('打开此账号',()=>api('account',a.id));
    button('返回账号',()=>show('accounts'));return;
  }
}
for(const key of ['accounts','edit','add'])cards.set(key,()=>accountCard(key));
