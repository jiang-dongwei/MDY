// The server's username is the login identity. The actor is its display name.
export function profileIdentity(id,credentials,request,onChange,{observe,initiallySignedOut=false}={}){
  let switching=null,signedOut=initiallySignedOut,generation=0;
  function result(saved,site,session,message){
    return {accountId:id,expectedUsername:saved?.account||'',username:site?.username||'',actor:site?.actor||'',
      verified:session==='already_logged_in',session,message};
  }
  async function inspect(internal=false){
    if(switching&&internal!==true)throw Error('账号切换中，请稍后重试');
    if(signedOut)return result(null,null,'logged_out','网站未登录');
    const saved=credentials();
    const site=await request('/api/session');
    if(switching&&internal!==true)throw Error('账号切换中，请稍后重试');
    const observed=observe?.(site);
    if(observed?.outcome==='verified')return result({account:observed.username},{username:observed.username,actor:observed.actor},'already_logged_in','已核验');
    if(observed?.outcome==='duplicate'||observed?.outcome==='mismatch')return {...result(saved,site,'identity_mismatch','请在该账号的独立窗口登录'),target:observed.target};
    if(!saved?.account)return result(saved,site,'unbound','登录计划站');
    if(!site?.actor)return result(saved,site,'logged_out','网站未登录');
    if(site.username!==saved.account)return result(saved,site,'identity_mismatch','登录身份不符');
    if(site.mustChangePassword)return result(saved,site,'manual_verification','请在计划站完成本人验证');
    if(observe)return result(saved,site,'unbound','会话未核验');
    return result(saved,site,'already_logged_in','已核验');
  }
  async function connect(explicit){
    if(switching)return switching;
    switching=(async()=>{
      const info=await inspect(true);
      if(info.verified||info.session==='manual_verification'||!explicit&&info.session==='identity_mismatch')return info;
      const saved=credentials();
      if(signedOut||!saved?.account||!saved.password||(!explicit&&saved.enabled===false))return info;
      // The normal login endpoint replaces this partition's cookie. Logging out
      // first could invalidate the wrong user's session on a different window.
      try{await request('/api/login',{username:saved.account,password:saved.password,rememberDevice:true});}
      catch(error){
        if(error.code==='MANUAL_VERIFICATION')return result(saved,null,'manual_verification',error.message);
        throw error;
      }
      const after=await inspect(true);
      await onChange();
      return after;
    })();
    try{return await switching;}finally{switching=null;}
  }
  async function requireVerified(){
    if(switching)throw Error('账号切换中，请稍后重试');
    const info=await inspect();
    if(!info.verified)throw Error('账号未核验：'+info.message);
    return info;
  }
  async function signIn({account,password,remember},before,rememberLogin){
    if(switching)throw Error('账号切换中，请稍后重试');
    switching=(async()=>{
      before(account);
      await request('/api/login',{username:account,password,rememberDevice:true});
      // Do not adopt or remember a differently named session after this app-owned login.
      const site=await request('/api/session');
      if(site?.username!==account||!site.actor||site.mustChangePassword)throw Error('登录身份未核验，请在计划站完成验证');
      const observed=observe?.(site);
      if(observed?.outcome!=='verified')throw Error('未能绑定此账号，请在账号专用窗口登录');
      let remembered=false;
      if(remember){try{rememberLogin({account,password,enabled:true});remembered=true;}catch{/* Authenticated session remains valid. */}}
      signedOut=false;
      await onChange();
      return {verified:true,remembered};
    })();
    try{return await switching;}finally{switching=null;}
  }
  async function logout(invalidate,markSignedOut){
    const before=await requireVerified();
    if(switching)throw Error('账号切换中，请稍后重试');
    switching=(async()=>{
      const fresh=await inspect(true);
      if(!fresh.verified||fresh.username!==before.username)throw Error('登录账号已变化');
      markSignedOut();signedOut=true;generation++;
      invalidate();
      await request('/api/logout',{});
      await onChange();
      const after=await request('/api/session');
      if(after?.username)throw Error('网站退出尚未确认');
    })();
    try{await switching;}finally{switching=null;}
  }
  return {id,connect,inspect,requireVerified,signIn,logout,generation:()=>generation};
}
