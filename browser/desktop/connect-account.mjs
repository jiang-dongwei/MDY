export function connectionPlan(ids,scope,current,selection){
  if(selection!==undefined){
    if(!Array.isArray(selection)||!selection.length||selection.some(id=>!ids.includes(id)))throw Error('请选择要连接的账号');
    return {targets:[...new Set(selection)]};
  }
  const granted=ids.filter(id=>scope.includes(id));
  if(granted.length)return {targets:granted};
  if(ids.includes(current))return {targets:[current]};
  if(ids.length===1)return {targets:ids};
  if(ids.length)return {choices:ids};
  throw Error('请先登录计划站');
}

export async function connectAccounts(targets,{start,inspect,setup,grant}){
  await start(targets);
  const inspectAll=()=>Promise.all(targets.map(async id=>{
    const info=await inspect(id);
    if(info?.bridge!=='connected'||info.verified!==true||info.accountId!==id||!info.username||info.username!==info.expectedUsername)
      throw Error('目标账号未核验或浏览器桥未连接，请先登录对应账号后重试');
    return info;
  }));
  const before=await inspectAll(),result=await setup(),after=await inspectAll();
  if(after.some((info,i)=>info.username!==before[i].username))throw Error('账号会话已变化，请重新核验');
  await grant(targets);
  return {...result,targets};
}