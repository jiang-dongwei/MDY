let lastConnection;
cards.set('connect',async()=>{
  const [accounts,granted]=await Promise.all([api('accounts'),api('accessIds')]);
  if(section!=='connect')return;
  const choices=accounts.map(a=>{
    if(accounts.length===1){note(a.account||a.name);return [a.id,{checked:true}];}
    const row=check(a.account||a.name,choicesById.get(a.id)??(granted.length?granted.includes(a.id):a.id===state.id));
    row.onchange=()=>choicesById.set(a.id,row.checked);
    return [a.id,row];
  });
  const result=el('div');result.className='session-result';result.setAttribute('role','status');$('body').append(result);
  const render=r=>{result.replaceChildren();if(!r)return;
    for(const session of r.sessions){const row=el('div');row.append(el('b',session.name),el('span',session.state));result.append(row);}
    result.append(el('p',r.message));};
  render(lastConnection);
  const connect=async()=>{result.textContent='正在读取账号连接回执…';
    try{lastConnection=await api('connect',choices.filter(([,item])=>item.checked).map(([id])=>id));render(lastConnection);}
    catch(e){result.replaceChildren();throw e;}};
  const test=button(accounts.length===1?'重新检测':'连接所选账号',connect,true);
  button('复制 AI 连接配置',async()=>status(await api('copyConfig')));
  if(accounts.length===1){test.disabled=true;try{await connect();}finally{test.disabled=false;}}
});
