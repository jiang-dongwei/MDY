export const actingRules='有明确账号时仅核验该账号，不能因权限不足换号、代批、自动登录或扩大授权。未指明账号时，仅单一已授权且已核验账号可自动选用；有多个账号时先列出选项。站点权限只对所查账号、对象和操作有效，其他已连接账号不是审批授权。审批和写入保持预览的原账号；审批人应通过本人已获授权的会话处理。';

export async function actingAccount({accountId,actor},{ids,check}){
  const scope=[...new Set(ids())];
  if(accountId!==undefined&&(typeof accountId!=='string'||!scope.includes(accountId)))return {outcome:'account_not_authorized'};
  if(actor!==undefined&&(typeof actor!=='string'||!actor.trim()||actor.length>100))return {outcome:'invalid_actor'};
  if(accountId===undefined&&scope.length!==1)return {outcome:scope.length?'choose_account':'no_account',accountIds:scope};
  const selected=accountId??scope[0];
  let info;
  try{info=await check(selected);}catch{return {outcome:'identity_unverified',accountId:selected};}
  if(!ids().includes(selected))return {outcome:'account_not_authorized'};
  if(accountId===undefined&&new Set(ids()).size!==1)return {outcome:'choose_account',accountIds:[...new Set(ids())]};
  if(info?.verified!==true||info.accountId!==selected||!info.username||info.expectedUsername!==info.username||!info.actor)return {outcome:'identity_unverified',accountId:selected};
  if(actor!==undefined&&actor!==info.actor&&actor!==info.username)return {outcome:'actor_mismatch',accountId:selected};
  return {outcome:'selected',accountId:selected,username:info.username,actor:info.actor};
}