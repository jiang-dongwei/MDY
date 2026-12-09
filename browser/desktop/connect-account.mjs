export function connectionPlan(ids,scope,current,selection){
  if(selection!==undefined){
    if(!Array.isArray(selection)||!selection.length||selection.some(id=>!ids.includes(id)))throw Error('请选择要连接的账号');
    return {targets:[...new Set(selection)]};
  }
  const intended=ids.filter(id=>scope.includes(id)||id===current);
  if(intended.length)return {targets:intended};
  if(ids.length===1)return {targets:ids};
  if(ids.length)return {choices:ids};
  throw Error('请先登录计划站');
}

export async function connectAccounts(targets,{start,inspect,setup,grant,probe}){
  const inspectOne=async id=>{
    const info=await inspect(id);
    if(info?.bridge!=='connected'||info.verified!==true||info.accountId!==id||!info.username||info.username!==info.expectedUsername||!info.actor)
      throw Error('目标账号未核验或浏览器桥未连接，请先登录对应账号后重试'+(info?.session?'（'+info.session+'）':''));
    return info.username;
  };
  const attempt=async(id,fn)=>{try{return {id,...await fn()};}catch(error){return {id,connected:false,message:error.message};}};
  const before=await Promise.all(targets.map(id=>attempt(id,async()=>{await start(id);return {username:await inspectOne(id)};})));
  let config={registered:false};
  if(before.some(r=>r.username))try{config=await setup();}catch{config.message='无法确认客户端配置，可重试或手动导入';}
  const rows=await Promise.all(before.map(row=>!row.username?row:attempt(row.id,async()=>{
    if(await inspectOne(row.id)!==row.username)throw Error('账号会话已变化，请重新核验');
    await grant([row.id]);
    if(!await probe(row.id,row.username))throw Error('工作区未核实该账号，请重试');
    return {connected:true};
  })));
  return {registered:config.registered===true,message:config.message||config.reason||'请核对客户端配置',rows};
}