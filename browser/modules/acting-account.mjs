export const actingRules='有明确账号时仅核验该账号，不能因权限不足换号、代批、自动登录或扩大授权。未指明账号时，仅单一已授权且已核验账号可自动选用；有多个账号时先列出选项。站点权限只对所查账号、对象和操作有效，其他已连接账号不是审批授权。审批和写入保持预览的原账号；审批人应通过本人已获授权的会话处理。';
export const permissionRules='执行前以官网核验的登录身份、当前连接配置的账号授权范围和网站对具体对象与操作的权限为准；保存登录不等于委托。用户已明确选定账号，且身份、连接范围和操作权限均符合时，直接进入该账号的正常流程，不另问「是否已获授权」，也不要求额外的委托证明。已授权的只读操作无需另外确认；写入按现有流程预览并确认一次，同一已确认操作不重复询问账号本人。权限拒绝或未知时停下，说明可走的官网授权或审批路径，不自动换号。';
export const accountSelectionRules='通常无需用户输入账号名或 accountId：未指定时，沿用唯一获授权并经官网核验的账号；有多个候选且无法确定时只问一次。用户也可选定账号。权限由工具核验，不要求用户声明已获授权。批量确认沿用预览账号。';
export const nextStepRules='主动说明当前账号能做什么、阻塞原因和下一步。待审只查原申请；网站明确返回审批人时才指出由谁本人处理，通过后核对业务是否生效。不足权限时提示官方授权或由有权人处理；只有另一个账号对该事项独立获授权且用户明确选定，才可作为新操作重新预览，不沿用旧预览。账号不明确时列出可用候选，独立获授权的多账号只读可并行。';
const choose='用 mdy_accounts 查看会话并明确选择 accountId；已连接不代表有业务或审批权限。';

export async function actingAccount({accountId,actor},{ids,check}){
  const scope=[...new Set(ids())];
  if(accountId!==undefined&&(typeof accountId!=='string'||!scope.includes(accountId)))return {outcome:'account_not_authorized',next:'请在对应账号窗口核对并连接，或由账号本人处理；不会自动扩大授权。'};
  if(actor!==undefined&&(typeof actor!=='string'||!actor.trim()||actor.length>100))return {outcome:'invalid_actor',next:choose};
  if(accountId===undefined&&scope.length!==1)return {outcome:scope.length?'choose_account':'no_account',accountIds:scope,next:scope.length?choose:'请在对应账号窗口登录并连接。'};
  const selected=accountId??scope[0];
  let info;
  try{info=await check(selected);}catch{return {outcome:'identity_unverified',accountId:selected,next:'请在该账号窗口核对登录会话。'};}
  if(!ids().includes(selected))return {outcome:'account_not_authorized',next:'账号授权已变化，请在对应账号窗口核对连接。'};
  if(accountId===undefined&&new Set(ids()).size!==1)return {outcome:'choose_account',accountIds:[...new Set(ids())],next:choose};
  if(info?.verified!==true||info.accountId!==selected||!info.username||info.expectedUsername!==info.username||!info.actor)return {outcome:'identity_unverified',accountId:selected,next:'请在该账号窗口核对登录会话。'};
  if(actor!==undefined&&actor!==info.actor&&actor!==info.username)return {outcome:'actor_mismatch',accountId:selected,next:'请核对登录名和 accountId，不按显示姓名猜测或换号。'};
  return {outcome:'selected',accountId:selected,username:info.username,actor:info.actor};
}