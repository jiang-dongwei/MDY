// The server's username is the login identity. The actor is its display name.
export function profileIdentity(id,credentials,request,onChange){
  let switching=null;
  function result(saved,site,session,message){
    return {accountId:id,expectedUsername:saved?.account||'',username:site?.username||'',actor:site?.actor||'',
      verified:session==='already_logged_in',session,message};
  }
  async function inspect(){
    const saved=credentials();
    const site=await request('/api/session');
    if(!saved?.account)return result(saved,site,'unbound','请先保存此窗口的账号');
    if(!site?.actor)return result(saved,site,'logged_out','网站未登录');
    if(site.username!==saved.account)return result(saved,site,'identity_mismatch','登录身份不符');
    if(site.mustChangePassword)return result(saved,site,'manual_verification','请在计划站完成本人验证');
    return result(saved,site,'already_logged_in','已核验');
  }
  async function connect(explicit){
    if(switching)return switching;
    switching=(async()=>{
      const info=await inspect();
      if(info.verified||info.session==='manual_verification')return info;
      const saved=credentials();
      if(!saved?.account||!saved.password||(!explicit&&saved.enabled===false))return info;
      // The normal login endpoint replaces this partition's cookie. Logging out
      // first could invalidate the wrong user's session on a different window.
      try{await request('/api/login',{username:saved.account,password:saved.password,rememberDevice:true});}
      catch(error){
        if(error.code==='MANUAL_VERIFICATION')return result(saved,null,'manual_verification',error.message);
        throw error;
      }
      const after=await inspect();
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
  return {id,connect,inspect,requireVerified};
}
