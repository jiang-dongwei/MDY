export async function connectAccount(id,{inspect,setup,grant}){
  const before=await inspect(id);
  if(before?.verified!==true||before.accountId!==id||!before.username||before.username!==before.expectedUsername)throw Error('请先进入该账号窗口并登录');
  const result=await setup(id);
  const after=await inspect(id);
  if(after?.verified!==true||after.accountId!==id||after.username!==before.username||after.expectedUsername!==before.username)throw Error('账号会话已变化，请重新核验');
  await grant(id);
  return result;
}