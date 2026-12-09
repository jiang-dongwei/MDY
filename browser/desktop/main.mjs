import {app,BrowserWindow,WebContentsView,ipcMain,Menu,session,clipboard,shell,nativeTheme,nativeImage,systemPreferences,dialog} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRelay} from '../../mcp/relay.mjs';
import {VERSION as terminalVersion} from '../../extension/core.js';
import {assembleExport} from '../../extension/html-export.js';
import {address,highlights} from './navigation.mjs';
import {themeSamples,appearanceChoices,shellTheme,changeAppearance} from './themes.mjs';
import {taskbarUpdateBadge} from './update-badge.mjs';
import {profileIdentity} from './identity.mjs';
import {readIdentity} from '../common.mjs';
import {storedLogin,loginInfo,saveLogin,forgetLogin} from './accounts.mjs';
import {verifiedProfiles,loginUsername} from './verified-profiles.mjs';
import {apiAccessPage,officialAPI} from './official-api.mjs';
import {officialIssuance} from './official-issuance.mjs';
import {documentedBusiness} from './business-transport.mjs';
import {attachTerminal} from './host.mjs';
import {attachDownloads} from './downloads.mjs';
import {shellStatePublisher} from './shell-state.mjs';
import {here,home,settings,profile,profiles,createProfile,save,read,call,receipt} from '../common.mjs';
import {checkUpdates,download,preparedFile} from '../updates.mjs';
import {clientConfig} from '../client-setup.mjs';
import {connectionPrompt} from '../modules/connection-prompt.mjs';
import {readRules,saveRules,ruleLabels} from '../modules/rules.mjs';
import {connectAccounts,connectionPlan} from './connect-account.mjs';
import {dispatch} from '../modules/service.mjs';
import {readPreferences,savePreferences} from '../modules/preferences.mjs';
import {projectTemplateDOM,templateReader} from './template-plan.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const retiredGuideURL=url=>/^mdy:\/\/guide\/?$/.test(url);
const newTabPage='https://www.google.com/';
const origin='https://plan.fpgabbs.cn',start=origin+'/workspace.html#projectTodos';
const id=process.argv.find(a=>/^[0-9a-f]{12}$/.test(a));
const qa=process.argv.includes('--smoke') && path.basename(home).startsWith('mdy-browser-qa-');
const p=profile(id);
const identities=verifiedProfiles(home,{profiles,loginInfo,canAdopt:a=>!connectionIds().includes(a.id)&&
  !['access.json','official-api.json','official-issuance.json'].some(file=>fs.existsSync(path.join(a.dir,file)))});
const foreground=()=>!qa&&!hidden&&!!win?.isVisible()&&!win.isMinimized()&&win.isFocused();
let hidden=process.argv.includes('--background');
let owner=Number(process.argv.find(a=>a.startsWith('--owner='))?.slice(8));
let staged=null,prompting=false,panel=null,panelKey='',panelHeight=178,restarting=false;
const themePath=path.join(home,'appearance.json');
function readAppearance(){try{return appearanceChoices(read(themePath));}catch{return appearanceChoices();}}
const logs=path.join(p.dir,'activity.json');
function log(text){const rows=fs.existsSync(logs)?read(logs):[];save(logs,[...rows.slice(-79),{time:new Date().toISOString(),text}]);}
function alive(pid){try{if(!Number.isInteger(pid)||pid<1)return false;process.kill(pid,0);return true;}catch{return false;}}
function life(a){try{const d=read(path.join(a.dir,'window.json'));return alive(d.pid)?d:null;}catch{return null;}}
function writeLife(){save(path.join(p.dir,'window.json'),{pid:process.pid,hidden});}
function saveTabs(){const tabs=[...views].map(([key,v])=>[key,v.webContents.getURL()]).filter(([,u])=>u==='about:blank'||/^https?:\/\//i.test(u));save(path.join(p.dir,'restart-tabs.json'),{urls:tabs.map(([,u])=>u),index:tabs.findIndex(([key])=>key===active)});}
function retired(){return path.join(p.dir,'exit-background.json');}
function launchEnabled(skip=[]){for(const a of profiles())if(a.id!==id&&!skip.includes(a.id)&&loginInfo(a).enabled&&!life(a))spawnAccount(a.id,true);}
function maybeNotify(foreground=(win?.isFocused()||win?.webContents.isFocused()||views.get(active)?.webContents.isFocused())&&win?.isVisible()&&!win?.isMinimized()){
  if(!staged||prompting||!foreground)return;
  const file=path.join(home,'last-update-notice.json');
  const previous=fs.existsSync(file)?read(file):null;
  if(previous?.version===staged.version&&previous.next>Date.now())return;
  if(drawer)return;
  save(file,{version:staged.version,next:Date.now()+10*60000});prompting=true;openPanel('updates',false);
  panel.webContents.send('desk:notice',{version:staged.version,notes:highlights(staged.notes)});
}
app.setPath('userData',path.join(p.dir,'browser-data'));
app.setAppUserModelId('MDY.PlanBrowser');app.setName('MDY 计划站');Menu.setApplicationMenu(null);
let identity;
let win,terminal,relay,active,release,checkError='',lastCheck='',checking,drawer=false,didQuit=false;
let repositoryTab;
let apiAccessWindow;
const official=officialAPI({owner:account=>identities.describe(account).account});
let seenIdentity,sessionCheck;
function inspectSession(){
  if(!identity||!foreground()||sessionCheck)return sessionCheck;
  sessionCheck=identity.inspect().then(info=>{
    win?.setTitle('MDY 计划站 · '+identities.describe(p).name);
    const signature=JSON.stringify([info.verified,info.session,info.actor,info.target]);
    if(seenIdentity!==signature){
      seenIdentity=signature;broadcast();
      if(drawer&&panelKey==='connect')panel.webContents.send('desk:identity-changed');
    }
    return info;
  }).catch(()=>null).finally(()=>{sessionCheck=null;});
  return sessionCheck;
}
let issuance;
let business;
let invalidateRelay=()=>{};
const logoutMarker=path.join(p.dir,'signed-out.json');
let webDownloads;
const shellState=shellStatePublisher();
const captionHeight=30;
const toolbarHeight=82;
const contentTop=captionHeight+toolbarHeight;
let frameTheme;
function captionOverlay(theme){
  // Read the system accessibility setting without changing Chromium's theme for web tabs.
  if(process.platform==='win32'&&nativeTheme.inForcedColorsMode){
    return {height:captionHeight,color:systemPreferences.getColor('window'),symbolColor:systemPreferences.getColor('window-text')};
  }
  return {height:captionHeight,color:theme.tint,symbolColor:theme.accent};
}
const views=new Map(), timers=[], recentTabs=new Set();
const panels=new Set(['connect','accounts','login','preferences','updates','rules','settings','downloads','error']);
const localPage=pathToFileURL(path.join(dir,'rail.html')).href;
function siteURL(url){try{const u=new URL(url);return u.origin===origin&&!u.username&&!u.password;}catch{return false;}}
function openApiAccess(){
  if(apiAccessWindow&&!apiAccessWindow.isDestroyed()){apiAccessWindow.focus();return;}
  // Share only this account's website partition, not the desktop bridge or MCP tab list.
  const child=new BrowserWindow({parent:win,title:'计划站 API 接入 · '+identities.describe(p).name,width:850,height:660,show:false,
    webPreferences:{partition:'persist:plan',sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
  apiAccessWindow=child;
  child.on('closed',()=>{apiAccessWindow=null;});
  child.on('page-title-updated',event=>event.preventDefault());
  const wc=child.webContents;
  for(const name of ['will-frame-navigate','will-redirect'])wc.on(name,(event,target)=>{
    if(!siteURL(event.url??target?.url??target))event.preventDefault();
  });
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  child.once('ready-to-show',()=>{if(!qa)child.show();});
  return child.loadURL(apiAccessPage).catch(()=>{if(!child.isDestroyed())child.close();throw Error('无法打开官方 API 页面');});
}
function model(){return {theme:shellTheme(readAppearance()),captionHeight,toolbarHeight,openPanel:drawer?panelKey:null,id,name:identities.describe(p).name,slot:p.slot,accounts:profiles().map(a=>({id:a.id,name:identities.describe(a).name,slot:a.slot})),
  active,tabs:[...views].map(([id,v])=>({id,title:v.webContents.getTitle()||'新标签页',url:v.webContents.getURL(),back:v.webContents.navigationHistory.canGoBack(),forward:v.webContents.navigationHistory.canGoForward()})),
  version:settings.version,previous:fs.existsSync(path.join(home,'previous'))?fs.readFileSync(path.join(home,'previous'),'utf8').trim():null,release:release?{version:release.version,notes:release.notes}:null,ready:staged?.version,checkError,lastCheck,checking:!!checking,drawer,terminal:terminalVersion};}
let updateBadge;
function syncBadge(refresh=false){if(win&&!win.isDestroyed())updateBadge?.(release,!hidden&&win.isVisible(),refresh);}
function broadcast(){if(!win||win.isDestroyed())return;const state=model();
  syncBadge();
  const overlay=captionOverlay(state.theme),signature=JSON.stringify(overlay);
  if(frameTheme!==signature){
    win.setTitleBarOverlay(overlay);
    win.setBackgroundColor(overlay.color);
    frameTheme=signature;
  }
  shellState.send(state,[win.webContents,panel?.webContents]);}
function positionPanel(){
  if(!panel||!win||win.isDestroyed())return;
  const [w,h]=win.getContentSize(),height=Math.min(panelHeight,h-contentTop-16),width=Math.min(292,w-68);
  const bottomOffset={settings:58,updates:108}[panelKey];
  const y=bottomOffset?h-height-bottomOffset:contentTop+(panelKey==='connect'?63:panelKey==='rules'||panelKey==='preferences'?115:9);
  panel.setBounds({x:w-52-width-5,y:Math.max(contentTop+3,Math.min(h-height-6,y)),width,height});
}
function openPanel(key,display=true){
  if(!panels.has(key))throw Error('未知面板');
  if(!panel)return;
  panelKey=key;drawer=true;positionPanel();win.contentView.addChildView(panel);panel.setVisible(true);if(!qa)panel.webContents.focus();
  if(display){panel.webContents.send('desk:panel',key);}
  broadcast();
}
function hidePanel(){
  if(!drawer||!panel)return;
  drawer=false;prompting=false;panel.setVisible(false);panel.webContents.send('desk:hidden');broadcast();
}

function layout(){if(!win||win.isDestroyed())return;const [w,h]=win.getContentSize();
  const width=52;positionPanel();
  const v=views.get(active);if(v)v.setBounds({x:0,y:contentTop,width:Math.max(0,w-width),height:Math.max(0,h-contentTop)});}
function select(id){if(!views.has(id))throw Error('标签已关闭');if(active&&views.has(active))win.contentView.removeChildView(views.get(active));
  recentTabs.delete(id);recentTabs.add(id);
  active=id;win.contentView.addChildView(views.get(id));if(drawer)win.contentView.addChildView(panel);layout();broadcast();}
function create(url){
  if(url!=='about:blank')url=address(url);const v=new WebContentsView({webPreferences:{partition:'persist:plan',sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
  const wc=v.webContents;views.set(wc.id,v);select(wc.id);
  for(const name of ['will-navigate','will-redirect'])wc.on(name,(e,url)=>{if(!/^https?:\/\//i.test(url)&&url!=='about:blank')e.preventDefault();});
  wc.setWindowOpenHandler(({url})=>{if(/^https?:\/\//i.test(url)||url==='about:blank')setImmediate(()=>create(url));return {action:'deny'};});
  wc.on('focus',hidePanel);wc.on('page-title-updated',broadcast);wc.on('did-navigate',broadcast);wc.on('did-navigate-in-page',broadcast);
  wc.on('before-input-event',(event,input)=>keyboard(event,input));wc.on('did-finish-load',()=>{if(siteURL(wc.getURL())){
    void inspectSession();
    terminal?.loaded(wc.id);syncSidebar(wc.id).catch(()=>{});}broadcast();});
  wc.on('did-fail-load',(_e,code,_desc,_url,main)=>{if(main&&code!==-3&&win&&!win.isDestroyed())
    shellState.send({...model(),error:'网页加载失败，可从地址栏刷新。'},[win.webContents],{force:true});});
  wc.loadURL(url).catch(()=>{});return wc.id;
}
async function syncSidebar(id){const hide=(await terminal.local.get('hideSidebar')).hideSidebar===true;
  return terminal.run(id,'document.documentElement.classList.toggle("mdy-hide-legacy-sidebar",'+hide+');if(!document.getElementById("mdy-desktop-legacy")){const s=document.createElement("style");s.id="mdy-desktop-legacy";s.textContent="html.mdy-hide-legacy-sidebar{--file-space:0px!important}html.mdy-hide-legacy-sidebar #fileSidebar{display:none!important}";document.head.append(s);}');}
function current(){if(!active)throw Error('请先打开计划站');return active;}
function keyboard(event,input){
  if(input.type!=='keyDown')return;
  const key=input.key.toLowerCase();
  if(input.control&&!input.alt&&!input.shift&&key==='j'){
    event.preventDefault();openPanel('downloads');return;
  }
  if(input.control&&['l','t','w','r','tab'].includes(key)){
    event.preventDefault();
    if(key==='l'){win.webContents.focus();win.webContents.send('desk:address');}
    if(key==='t'){create(newTabPage);win.webContents.focus();win.webContents.send('desk:address');}
    if(key==='w')actions('closeTab',active);
    if(key==='r')actions('refresh');
    if(key==='tab'){const ids=[...views.keys()];select(ids[(ids.indexOf(active)+(input.shift?-1:1)+ids.length)%ids.length]);}
  }else if(input.alt&&['arrowleft','arrowright'].includes(key)){
    event.preventDefault();actions(key==='arrowleft'?'back':'forward');
  }
}
async function updates(){if(checking)return checking;checking=(async()=>{
  try{release=await checkUpdates();lastCheck=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    if(!release&&staged)release=staged;
    if(!release)staged=null;
    broadcast();
    if(release&&(staged?.version!==release.version||(staged.sourceDigest||staged.digest)!==release.digest)){
      const folder=path.join(home,'downloads');
      let candidate=release,file;
      const prepare=file=>promisify(execFile)(file,['--prepare-only'],{windowsHide:true,timeout:180000,env:{...process.env,MDY_BROWSER_HOME:home}});
      try{file=await preparedFile(release,folder)||await download(release,path.join(home,'downloads'));await prepare(file);}
      catch(error){
        if(!release.fullInstaller)throw error;
        candidate={...release,...release.fullInstaller};
        file=await preparedFile(candidate,folder)||await download(candidate,folder);await prepare(file);
      }
      save(path.join(folder,'prepared-'+candidate.digest+'.json'),{file});staged={...candidate,sourceDigest:release.digest,file};log('新版 '+release.version+' 已下载并校验');
    }
    checkError='';
  }catch(e){checkError=e.message;}
})().finally(()=>{checking=null;broadcast();maybeNotify();});broadcast();return checking;}
function spawnAccount(pid,background=false,login=false,intent){
  const args=[pid,...(background?['--background','--owner='+process.pid]:[]),...(qa?['--smoke']:[]),...(login?['--login-panel']:[]),...(intent?[intent]:[])];
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(process.execPath,args,{cwd:home,env,detached:true,stdio:'ignore'});
  child.once('error',e=>log('账号窗口未能打开：'+e.message));child.unref();
}
async function windowIdentity(a,login=false){
  if(a.id===id)return login?identity.connect(true):identity.inspect();
  if(login&&!life(a))spawnAccount(a.id,true);
  const end=Date.now()+18000;let last;
  do{
    try{
      if(life(a)){
        const cfg=read(path.join(a.dir,'connection.json'));
        if(login)await readIdentity(cfg,a.id,false,end);
        return await readIdentity(cfg,a.id,login,end);
      }
    }catch(error){
      last=error;
      if(error.message.includes('重启')||error.message.includes('原 jobId')||!login)throw error;
    }
    if(!login)break;
    await new Promise(ok=>setTimeout(ok,Math.max(0,Math.min(300,end-Date.now()))));
  }while(Date.now()<end);
  throw Error(last?.message||'账号窗口未就绪');
}
const connectionIds=()=>{const file=path.join(home,'workspace-access.json');return fs.existsSync(file)?read(file).ids:[];};
function saveConnectionIds(change){
  const file=path.join(home,'workspace-access.json'),lock=file+'.lock';
  let fd;try{fd=fs.openSync(lock,'wx');save(file,{ids:change(connectionIds())});}
  finally{if(fd!==undefined){fs.closeSync(fd);fs.rmSync(lock,{force:true});}}
}
async function registerClient(){
  const {stdout}=await promisify(execFile)(path.join(root,'runtime/node.exe'),[path.join(here,'cli.mjs'),'connect',id],{windowsHide:true,encoding:'utf8'});
  return JSON.parse(stdout);
}
async function workspaceVerified(target,username){
  if(!username)return false;
  const info=await dispatch(null,'mdy_acting_account',{accountId:target});
  return info.outcome==='selected'&&info.accountId===target&&info.username===username&&identities.describe(profile(target)).account===username;
}
async function logoutHere(){
  await identity.logout(()=>{invalidateRelay();business?.invalidate();issuance?.invalidate();},()=>save(logoutMarker,{signedOut:true}));
  await inspectSession();
}
function showProfileIntent(args){
  if(qa)return false;
  if(args.includes('--confirm-profile-logout')){
    void (async()=>{
      const info=await identity.inspect();if(!info.verified){openPanel('accounts');return;}
      const {response}=await dialog.showMessageBox(win,{message:'登出 '+info.actor+'？',buttons:['取消','登出'],defaultId:0,cancelId:0});
      if(response===1&&(await identity.requireVerified()).username===info.username)await logoutHere();
      openPanel('accounts');
    })().catch(()=>{openPanel('accounts');});
    return true;
  }
  return false;
}
function snapshotRestart(){
  const others=profiles().filter(a=>a.id!==id).map(a=>({a,window:life(a)})).filter(a=>a.window);
  saveTabs();save(path.join(home,'restart-accounts.json'),{active:id,others:others.filter(a=>!a.window.hidden).map(({a})=>a.id),hidden:others.filter(a=>a.window.hidden).map(({a})=>a.id)});
  return others;
}
async function closeOtherAccounts(others){
  for(const {a,window} of others)save(path.join(a.dir,'exit-background.json'),{pid:window.pid,restart:true});
  for(let i=0;i<100&&others.some(({window})=>alive(window.pid));i++)await new Promise(ok=>setTimeout(ok,100));
  if(others.some(({window})=>alive(window.pid)))throw Error('其他账号正在退出，请稍后重试');
}
async function handoffRestart(file,others){
  const token=randomUUID(),dir=path.join(home,'restart-ready'),accepted=path.join(dir,token+'.accepted');
  fs.mkdirSync(dir,{recursive:true});
  const env={...process.env,MDY_BROWSER_HOME:home};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(file,['--update','--wait-pid',String(process.pid),'--restart','--handoff',token],{cwd:home,detached:true,stdio:'ignore',windowsHide:false,env});
  try{
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
    for(let i=0;i<100;i++){
      if(fs.existsSync(accepted)){
        await closeOtherAccounts(others);
        if(child.exitCode!==null||child.signalCode)break;
        saveTabs();child.unref();setImmediate(()=>app.quit());return;
      }
      if(child.exitCode!==null||child.signalCode)break;
      await new Promise(ok=>setTimeout(ok,100));
    }
    throw Error('安装程序未确认接管，当前窗口仍可使用。请重新检查更新或运行完整安装包。');
  }catch(e){if(child.pid&&child.exitCode===null)child.kill();throw e;}
  finally{fs.rmSync(accepted,{force:true});}
}
async function actions(op,value){
  switch(op){
    case 'state': return model();
    case 'panel': if(value===panelKey&&drawer)hidePanel();else openPanel(value);return;
    case 'dismiss':hidePanel();return;
    case 'resizePanel':panelHeight=Math.max(92,Math.min(410,Number(value)||178));positionPanel();return;
    case 'downloads':return webDownloads.list();
    case 'cancelDownload':return webDownloads.cancel(value);
    case 'revealDownload':return webDownloads.reveal(value);
    case 'updates': await updates();return model();
    case 'accounts':{
      const mine=await identity.inspect().catch(()=>({message:'会话未核验'}));
      return profiles().filter(a=>a.id===id||identities.describe(a).account).map(a=>({id:a.id,...identities.describe(a),...(a.id===id?{identity:mine}:{})}));
    }
    case 'accountRowState':{
      const a=profile(value);
      try{const info=await windowIdentity(a);return {verified:info.verified===true};}catch{return {verified:false};}
    }
    case 'newAccount':{
      const a=createProfile('登录计划站',undefined,{neutral:true});hidePanel();spawnAccount(a.id,false,true);return;
    }
    case 'webLogin':hidePanel();create(start);return;
    case 'signIn':{
      if(!foreground()||!loginUsername(value?.account)||typeof value.password!=='string'||!value.password.length||value.password.length>300||value.password.includes('\0'))throw Error('请填写有效账号和密码');
      try{const result=await identity.signIn(value,username=>{
        const login=identities.describe(p);
        if(login.locked||(!login.account&&!identities.canAdopt(p))||(login.account&&login.account!==username)||identities.owner(username,id))throw Error('请在账号专用窗口登录');
      },record=>saveLogin(p,record));fs.rmSync(logoutMarker,{force:true});await inspectSession();return result;}
      catch(error){throw Error(error.code==='MANUAL_VERIFICATION'?'请在网页完成本人验证':'未能登录或核验账号，请检查账号、密码或在网页完成验证');}
    }
    case 'forgetLogin':if(!identities.bound(p))throw Error('请先核验账号身份');forgetLogin(p);return;
    case 'logout':{
      const a=profile(value);
      if(a.id===id)return logoutHere();
      if(!life(a))throw Error('请先进入此账号窗口');
      hidePanel();spawnAccount(a.id,false,false,'--confirm-profile-logout');return;
    }
    case 'openIdentityWindow':{
      const mine=await identity.inspect();if(!mine.target||value!==mine.target)throw Error('请从账号列表打开独立窗口');
      spawnAccount(mine.target);return;
    }
    case 'openAccountWindow':{
      const a=profile(value);if(!identities.describe(a).account)throw Error('此账号尚未核验');
      if(a.id!==id){hidePanel();spawnAccount(a.id);}return;
    }
    case 'github':{
      hidePanel();
      const url='https://github.com/'+settings.repository;
      const existing=[...views.values()].find(v=>v.webContents.getURL().replace(/\/$/,'')===url);
      if(existing)select(existing.webContents.id);
      else if(views.has(repositoryTab)&&!views.get(repositoryTab).webContents.getURL()&&views.get(repositoryTab).webContents.isLoading())select(repositoryTab);
      else repositoryTab=create(url);
      return;
    }
    case 'account':{
      const a=profile(value);
      let info;
      if(a.id===id)info=await identity.connect(true);
      else{
        if(!life(a))spawnAccount(a.id,true);
        const end=Date.now()+15000;let cfg;
        while(Date.now()<end){
          try{cfg=read(path.join(a.dir,'connection.json'));await readIdentity(cfg,a.id);break;}
          catch(error){cfg=null;if(error.message.includes('重启'))throw error;await new Promise(ok=>setTimeout(ok,300));}
        }
        if(!cfg)throw Error('未切换成功：账号窗口未就绪');
        info=await readIdentity(cfg,a.id,true);
      }
      if(!info.verified)throw Error('未切换成功：'+info.message);
      if(a.id!==id)spawnAccount(a.id);
      return;
    }
    case 'copyDom':{
      hidePanel();
      const tabId=current(),wc=views.get(tabId).webContents;
      const url=wc.getURL();
      if(!siteURL(url))throw Error('请先切到要复制的计划站网页。');
      let changed=false;
      const watchNavigation=(_event,_url,_inPlace,isMainFrame)=>{if(isMainFrame)changed=true;};
      const checkTarget=()=>{
        if(changed||active!==tabId||wc.isDestroyed()||wc.getURL()!==url)throw Error('目标网页已变化，请重新复制。');
      };
      const send=(action,params)=>terminal.send({kind:'export',tabId,action,params});
      wc.on('did-start-navigation',watchNavigation);
      let meta;
      try{
        meta=await send('begin',{kind:'raw'});
        const html=await assembleExport(meta,offset=>{
          checkTarget();
          return send('chunk',{exportId:meta.exportId,offset});
        });
        checkTarget();
        clipboard.writeText(html);
      }finally{
        wc.removeListener('did-start-navigation',watchNavigation);
        if(meta)await send('release',{exportId:meta.exportId}).catch(()=>{});
      }
      return;
    }
    case 'copyConfig':clipboard.writeText(JSON.stringify(clientConfig(),null,2));return '连接配置已复制';
    case 'copyConnectionPrompt':clipboard.writeText(connectionPrompt());return '连接提示词已复制';
    case 'rulesRead':return {...readRules(),labels:ruleLabels};
    case 'rulesSave':return saveRules(value);
    case 'accessIds':return connectionIds();
    case 'workspaceVerified':return workspaceVerified(value,identities.describe(profile(value)).account);
    case 'officialApiInfo':{
      const a=profile(value);if(!identities.describe(a).account)throw Error('请先登录该账号');
      return official.info(a);
    }
    case 'officialApiVerify':{
      if(typeof value?.token!=='string'||!foreground())throw Error('请在连接面板验证');
      const a=profile(value.id),expected=identities.describe(a).account;
      if(!expected)throw Error('请先登录该账号');
      const verify=async()=>{
        const info=await windowIdentity(a);
        if(!info.verified||info.accountId!==a.id||info.username!==expected||info.expectedUsername!==expected||identities.describe(a).account!==expected)
          throw Error('请先核验该账号的登录状态');
      };
      await verify().catch(()=>{throw Error('该账号尚未核验，请先从「账号」进入并登录');});
      const policy={expected,authorize:verify};
      const result=value.token.trim()?await official.save(a,value.token,policy):await official.test(a,policy);
      if(['saved','available'].includes(result.outcome)){
        const entry=official.assignment(a);
        if(entry?.username===expected)official.enableBusiness(a,entry.id);
      }
      return result;
    }
    case 'officialApiBusiness':{
      if(!foreground()||!connectionIds().includes(p.id))throw Error('请先核验并连接此账号');
      if(value!==true){official.disableBusiness(p);return;}
      const info=await identity.requireVerified(),entry=official.assignment(p);
      if(!entry||entry.username!==info.username||entry.record.check!=='available')throw Error('请先验证此窗口保存的令牌');
      const {response}=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','启用'],defaultId:0,cancelId:0,
        message:'将本机令牌用于 '+info.username+' 的官方 API？',detail:'请确认令牌是你为此账号选择的。官网 API 不独立返回令牌归属；任务更新每批仍由你确认。'});
      if(response===1&&(await identity.requireVerified()).username===entry.username&&connectionIds().includes(p.id)&&!official.enableBusiness(p,entry.id))throw Error('令牌已变化，请重新核对');
      return;
    }
    case 'officialApiSave':if(value?.id===p.id)return official.save(p,value.token);throw Error('请在对应账号窗口操作');
    case 'officialApiTest':if(value===p.id)return official.test(p);throw Error('请在对应账号窗口操作');
    case 'officialApiRemove':if(value===p.id)return official.remove(p);throw Error('请在对应账号窗口操作');
    case 'officialApiApprove':return issuance.approve(value);
    case 'officialApiAcknowledge':return issuance.acknowledge();
    case 'officialApiOpen':{
      if(value!==p.id)throw Error('请在对应账号窗口打开官方 API 页面');
      return openApiAccess();
    }
    case 'connectSession':case 'connectLogin':{
      if(!connectionIds().includes(value))throw Error('该账号未获本机连接授权');
      const a=profile(value),login=op==='connectLogin';
      if(login){const saved=loginInfo(a);if(!saved.saved||saved.locked)throw Error(saved.locked?'登录资料无法解锁，请重新保存':'请先保存登录账号和密码');}
      try{return await windowIdentity(a,login);}
      catch(error){return {accountId:a.id,verified:false,session:login?'verification_failed':'unavailable',message:error.message};}
    }
    case 'prefsRead':return readPreferences();
    case 'prefsSave':return savePreferences(value);
    case 'connect':{
      await identity.inspect().catch(()=>null); // First website login can bind this profile here.
      const known=profiles().filter(a=>identities.describe(a).account);
      const plan=connectionPlan(known.map(a=>a.id),connectionIds(),id,value);
      if(plan.choices)return plan;
      return connectAccounts(plan.targets,{
        start:async target=>{
          if(target===id&&!([...views.values()].some(v=>siteURL(v.webContents.getURL()))))create(start);
          if(target!==id&&!life(profile(target)))spawnAccount(target,true);
        },
        inspect:async target=>{
          const a=profile(target),end=Date.now()+18000;
          do{try{
            const info=await readIdentity(read(path.join(a.dir,'connection.json')),target,false,Math.min(end,Date.now()+8000));
            // Concurrent panel/status reads can race a short-lived session check. Retry only
            // transient verification failures, never substitute another account or log in.
            if(info.bridge==='connected'&&info.session!=='verification_failed')return {...info,expectedUsername:identities.describe(a).account};
          }catch{}
          await new Promise(ok=>setTimeout(ok,Math.max(0,Math.min(300,end-Date.now()))));}while(Date.now()<end);
          throw Error(identities.describe(a).name+' 未连通，请检查登录后重试');
        },setup:registerClient,probe:workspaceVerified,grant:targets=>saveConnectionIds(ids=>[...new Set([...ids,...targets])])});
    }
    case 'tab':select(Number(value));return;
    case 'newTab':create(newTabPage);return;
    case 'navigate':{const url=address(value);views.get(current()).webContents.loadURL(url).catch(()=>{});return;}
    case 'refresh':views.get(current()).webContents.reload();return;
    case 'back':case 'forward':{const h=views.get(current()).webContents.navigationHistory;if(op==='back'&&h.canGoBack())h.goBack();if(op==='forward'&&h.canGoForward())h.goForward();return;}
    case 'closeTab':{const tab=Number(value)||active,v=views.get(tab);if(!v)return;
      if(views.size===1)create(newTabPage);
      recentTabs.delete(tab);
      if(tab===active)select([...recentTabs].at(-1));
      views.delete(tab);v.webContents.close();broadcast();return;}
    case 'dismissNotice':if(staged)save(path.join(home,'last-update-notice.json'),{version:staged.version,next:Date.now()+10*60000});hidePanel();return;
    case 'theme':case 'mode':save(themePath,changeAppearance(readAppearance(),op,value));broadcast();return;
    case 'preferences': return {themes:themeSamples,...readAppearance(),hideSidebar:(await terminal.local.get('hideSidebar')).hideSidebar||false};
    case 'hideSidebar': await terminal.local.set({hideSidebar:value===true});await Promise.all([...views.keys()].map(id=>syncSidebar(id).catch(()=>{})));return;
    case 'upgrade': {
      if(restarting)throw Error('正在准备重启，请稍候');
      if(!staged||staged.version!==value)throw Error('更新尚未准备好');
      restarting=true;
      try{
        const file=await preparedFile(staged,path.join(home,'downloads'));if(!file){staged=null;throw Error('安装包已改变，请重新检查更新');}
        await handoffRestart(file,snapshotRestart());
      }catch(e){restarting=false;throw e;}
      return;}
    case 'rollback': {if(!fs.existsSync(path.join(home,'previous')))throw Error('没有可用的上一版本');
      const {response}=await (await import('electron')).dialog.showMessageBox(win,{type:'question',buttons:['取消','切回上一版'],defaultId:0,cancelId:0,message:'请先保存当前页面。关闭本窗口并切回上一个版本？'});
      if(response===1){await closeOtherAccounts(snapshotRestart());spawn(path.join(home,'MDYPlan.exe'),['--rollback','--wait-pid',String(process.pid)],{detached:true,stdio:'ignore',windowsHide:true}).unref();setImmediate(()=>app.quit());}return;}
    default: throw Error('未知控件');
  }
}
async function boot(){
  const lock=path.join(p.dir,'session.lock');fs.mkdirSync(path.dirname(app.getPath('userData')),{recursive:true});
  function ready(args){
    const token=args.find(a=>a.startsWith('--restart-token='))?.slice(16);
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(token||''))return;
    save(path.join(home,'restart-ready',token+'.json'),{id,pid:process.pid,version:settings.version,visible:win.isVisible()});
  }
  function restoreAccounts(args){
    const restore=(prefix,background)=>{
      const ids=args.find(a=>a.startsWith(prefix))?.slice(prefix.length).split(',')||[];
      for(const a of profiles())if(a.id!==id&&ids.includes(a.id)&&(!background||!life(a)))spawnAccount(a.id,background);
      return ids;
    };
    const visible=restore('--restore=',false),background=restore('--restore-hidden=',true);
    launchEnabled([...visible,...background]);
  }
  if(!app.requestSingleInstanceLock()){app.quit();return;}
  let booted=false;const pendingLaunches=[];
  function reopen(args){
    const wasHidden=hidden;hidden=false;owner=0;writeLife();if(wasHidden)updates();
    if(!qa){if(win.isMinimized())win.restore();win.show();win.focus();}
    if(args.includes('--launch-group'))restoreAccounts(args);
    showProfileIntent(args);
    ready(args);
  }
  app.on('second-instance',(_e,args)=>{if(args.includes('--background')){if(terminal)for(const v of views.values())if(siteURL(v.webContents.getURL()))terminal.loaded(v.webContents.id);return;}
    if(booted)reopen(args);else pendingLaunches.push(args);
  });
  if(qa)app.commandLine.appendSwitch('disable-gpu');
  await app.whenReady();
  fs.writeFileSync(lock,String(process.pid));
  const file=path.join(p.dir,'connection.json');
  const cfg=fs.existsSync(file)?read(file):{clientToken:randomBytes(32).toString('hex'),bridgeToken:randomBytes(32).toString('hex'),bridgeId:randomUUID()};
  let readTemplate;
  const desktopRelay=createRelay({...cfg,desktop:true,templatePlan:(args,signal)=>readTemplate?.(args,signal)??{outcome:'window_not_ready'},officialBusiness:(args,signal)=>business?.run(args,signal)??{outcome:'window_not_ready'},officialTokens:(args,signal)=>{
    if(args?.accountId!==p.id)return {outcome:'account_mismatch'};
    const {accountId,...operation}=args;
    return issuance?.mcp(operation,signal)??{outcome:'window_not_ready'};
  },
    checkRelease:async()=>{if(terminalVersion!==settings.terminalVersion)throw Error('本机组件版本不匹配');}});
  relay=desktopRelay.server;invalidateRelay=desktopRelay.invalidate;
  await new Promise((ok,fail)=>{relay.once('error',fail);relay.listen(0,'127.0.0.1',ok);});
  cfg.url='http://127.0.0.1:'+relay.address().port;save(file,cfg);
  session.fromPartition('persist:plan').setPermissionRequestHandler((_wc,_perm,cb)=>cb(false));
  const overlay=captionOverlay(shellTheme(readAppearance()));
  frameTheme=JSON.stringify(overlay);
  win=new BrowserWindow({width:1380,height:880,minWidth:740,minHeight:580,title:'MDY 计划站 · '+p.name,show:false,backgroundColor:overlay.color,titleBarStyle:'hidden',titleBarOverlay:overlay,icon:path.join(dir,'plan.ico'),webPreferences:{preload:path.join(dir,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  nativeTheme.on('updated',broadcast);
  win.setAppDetails({appId:'MDY.PlanBrowser',appIconPath:path.join(dir,'plan.ico'),appIconIndex:0,
    relaunchCommand:'"'+path.join(home,'MDYPlan.exe')+'"',relaunchDisplayName:'MDY 计划站'});
  if(process.platform==='win32'){
    updateBadge=taskbarUpdateBadge(win,nativeImage.createFromPath(path.join(dir,'update-badge.png')));
    const refreshTaskbar=()=>{
      syncBadge(true);
      for(const delay of [200,1000])setTimeout(()=>syncBadge(true),delay).unref();
    };
    win.on('show',refreshTaskbar);win.on('restore',refreshTaskbar);win.on('focus',refreshTaskbar);
    win.on('hide',()=>syncBadge());
    if(!hidden){
      const refreshLauncher=(attempt=0)=>{
        if(win.isDestroyed())return;
        execFile(path.join(root,'MDYPlan.exe'),['--refresh-launcher'],{windowsHide:true,timeout:15000},error=>{
          if(error?.code===1&&attempt<2)setTimeout(()=>refreshLauncher(attempt+1),[1000,4000][attempt]).unref();
        });
      };
      refreshLauncher();
    }
  }
  panel=new WebContentsView({webPreferences:{preload:path.join(dir,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  for(const wc of [win.webContents,panel.webContents])wc.on('dom-ready',()=>shellState.reset(wc));
  panel.setBackgroundColor('#00000000');panel.setBorderRadius?.(13);panel.setVisible(false);
  panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));panel.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('blur',hidePanel);win.webContents.on('focus',()=>{if(!prompting)hidePanel();});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('before-input-event',keyboard);win.on('resize',layout);
  win.on('focus',()=>{broadcast();maybeNotify();void inspectSession();});win.on('closed',()=>{if(panel&&!panel.webContents.isDestroyed())panel.webContents.close();for(const v of views.values())if(!v.webContents.isDestroyed())v.webContents.close();views.clear();app.quit();});
  const partition=session.fromPartition('persist:plan');
  webDownloads=attachDownloads(partition,{
    owner:win,
    accept:wc=>!!wc&&!wc.isDestroyed()&&views.get(wc.id)?.webContents===wc&&win.isVisible()&&!win.isMinimized(),
    send:rows=>{
      if(win.isDestroyed())return;
      for(const wc of [win.webContents,panel.webContents])if(!wc.isDestroyed())wc.send('desk:downloads',rows);
    },
    reveal:file=>shell.showItemInFolder(file)
  });
  win.once('closed',()=>webDownloads.dispose());
  async function authRequest(route,body){
    const res=await partition.fetch(origin+route,{method:body?'POST':'GET',credentials:'include',cache:'no-store',redirect:'error',
      headers:body?{'Content-Type':'application/json',Origin:origin}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000)});
    if(!body&&res.status===401)return null;
    if(!res.ok){
      if(body&&[403,428].includes(res.status))throw Object.assign(Error('网站拒绝自动登录，请在计划站核对并完成本人验证（HTTP '+res.status+'）'),{code:'MANUAL_VERIFICATION'});
      throw Error(body?(res.status===401?'账号或密码错误':res.status===429?'登录尝试过多，请稍后重试':'登录失败（HTTP '+res.status+'）'):'无法核验网站会话（HTTP '+res.status+'）');
    }
    return res.json();
  }
  identity=profileIdentity(id,()=>fs.existsSync(logoutMarker)?null:storedLogin(p),authRequest,async()=>{
    for(const v of views.values())if(siteURL(v.webContents.getURL()))v.webContents.reload();
  },{observe:site=>identities.observe(p,site,{foreground:foreground()}),initiallySignedOut:fs.existsSync(logoutMarker)});
  const closing=new AbortController();win.once('closed',()=>closing.abort());
  readTemplate=templateReader({accountId:p.id,allowed:()=>!closing.signal.aborted&&connectionIds().includes(p.id),identity,
    preferences:readPreferences,request:(url,options)=>partition.fetch(url,options),async project(html){
      const clean=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'template-snapshot'}});
      try{
        await clean.loadURL('data:text/html,'+encodeURIComponent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">'));
        return await clean.webContents.executeJavaScript(`(${projectTemplateDOM.toString()})(${JSON.stringify(html)})`);
      }finally{if(!clean.isDestroyed())clean.destroy();}
    }});
  business=documentedBusiness({account:p,credential:official,root:home,requireVerified:()=>identity.requireVerified(),sessionGeneration:identity.generation,
    allowed:()=>!closing.signal.aborted&&connectionIds().includes(p.id),async confirm(items){
      if(!foreground())return false;
      const {response}=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','提交修改'],defaultId:0,cancelId:0,
        message:'为 '+identities.describe(p).name+' 提交官方 API 任务修改？',
        detail:items.map(i=>i.id+'：'+i.before.status+' → '+i.after.status+'；计划日期 '+(i.before.targetDate||'空')+' → '+(i.after.targetDate||'空')).join('\n')+
          '\n提交前会核对当前字段。网站未承诺原子版本检查；结果不明不会重发。'});
      return response===1;
    }});
  issuance=officialIssuance({account:p,credential:official,requireVerified:()=>identity.requireVerified(),
    allowed:()=>!closing.signal.aborted&&connectionIds().includes(p.id),request:(url,options)=>partition.fetch(url,options),
    onPrepared(){if(drawer&&panelKey==='connect'&&!panel.webContents.isDestroyed())panel.webContents.send('desk:official-prepared');},
    watchSession(){
      const controller=new AbortController();
      const changed=(_event,cookie)=>{
        const domain=cookie.domain?.replace(/^\./,'');const host=new URL(origin).hostname;
        if(domain&&(host===domain||host.endsWith('.'+domain)))controller.abort();
      };
      partition.cookies.on('changed',changed);
      return {signal:AbortSignal.any([closing.signal,controller.signal]),close:()=>partition.cookies.off('changed',changed)};
    },
    async confirm(entry){
      if(qa||!win.isVisible()||!win.isFocused())return false;
      const {response}=await dialog.showMessageBox(win,{type:'warning',buttons:['取消',entry?'生成并保存':'已检查，解除拦截'],cancelId:0,defaultId:0,
        message:entry?'为 '+entry.username+' 生成个人访问令牌？':'已在官方页面检查上次生成结果？',
        detail:entry?'用途：'+entry.purpose+'。新令牌只加密保存在本机，将替换本机旧令牌，不会撤销网站令牌。':'如上次生成已经成功，请勿在不需要的情况下重复生成。'});
      return response===1;
    }});
  terminal=await attachTerminal(p,{url:cfg.url,token:cfg.bridgeToken,bridgeId:cfg.bridgeId,enabled:true},views,()=>active,select,create,identity);
  ipcMain.handle('desk:action',(event,op,val)=>{
    const panelSender=event.sender===panel.webContents&&event.senderFrame?.url===localPage+'?panel=1';
    const chromeSender=event.sender===win.webContents&&event.senderFrame?.url===localPage;
    if(!(panelSender||chromeSender)||event.senderFrame!==event.sender.mainFrame)throw Error('未知面板');
    if(typeof op==='string'&&op.startsWith('officialApi')&&!(panelSender&&drawer&&panelKey==='connect'&&['officialApiInfo','officialApiVerify'].includes(op)))throw Error('请先打开对应账号设置');
    if(['signIn','forgetLogin'].includes(op)&&!(panelSender&&drawer&&panelKey==='login'))throw Error('请先打开登录面板');
    if(op==='logout'&&!(panelSender&&drawer&&panelKey==='accounts'&&foreground()))throw Error('请在账号面板退出');
    if(op==='connect'&&!(panelSender&&drawer&&panelKey==='connect'&&foreground()))throw Error('请先打开连接面板');
    if(['rulesRead','rulesSave'].includes(op)&&!(panelSender&&drawer&&panelKey==='rules'))throw Error('请先打开规则面板');
    if(op==='copyConnectionPrompt'&&!(panelSender&&drawer&&panelKey==='connect'))throw Error('请先打开连接面板');
    return actions(op,val);
  });
  await Promise.all([win.loadFile(path.join(dir,'rail.html')),panel.webContents.loadFile(path.join(dir,'rail.html'),{query:{panel:'1'}})]);
  const tabsFile=path.join(p.dir,'restart-tabs.json');
  const hadTabs=fs.existsSync(tabsFile);
  if(hadTabs){
    const restored=read(tabsFile);
    const ids=restored.urls.map(url=>retiredGuideURL(url)?null:create(url));
    select(ids[restored.index]||ids.find(Boolean)||create(start));
  }else create(start);
  let failedSwitch='';
  if(loginInfo(p).enabled){
    try{const result=await identity.connect(false);if(!result.verified)failedSwitch=result.message;}
    catch(error){failedSwitch=error.message;}
    if(failedSwitch)log('未切换成功：'+failedSwitch);
  }
  await readPreferences().catch(()=>log('暂未读取本机个人偏好'));
  writeLife();log(hidden?'后台账号已启动':'浏览器已启动');booted=true;
  if(!qa&&!hidden){
    win.show();
    if(showProfileIntent(process.argv)){}
    else if(process.argv.includes('--login-panel')||!identities.describe(p).account&&!hadTabs)openPanel('login');
    else if(failedSwitch)openPanel('accounts');
    void inspectSession();
  }
  if(process.argv.includes('--launch-group'))restoreAccounts(process.argv);
  if(hadTabs)fs.rmSync(tabsFile,{force:true});
  ready(process.argv);
  for(const args of pendingLaunches)reopen(args);
  timers.push(setInterval(()=>{const stop=fs.existsSync(retired())?read(retired()):null;if(stop?.pid===process.pid){if(stop.restart)saveTabs();app.quit();}else if(hidden&&owner&&!alive(owner))app.quit();},500));
  if(!hidden)updates();
  timers.push(setInterval(()=>{if(!hidden)updates();},5*60*1000));
  fs.watchFile(themePath,{interval:700,persistent:false},broadcast);
  timers.push(setInterval(maybeNotify,5000));
  let inspectedCookie=false;
  const cookieChange=(_event,cookie)=>{
    const domain=cookie.domain?.replace(/^\./,''),host=new URL(origin).hostname;
    if(domain&&(host===domain||host.endsWith('.'+domain)))inspectedCookie=true;
  };
  partition.cookies.on('changed',cookieChange);win.once('closed',()=>partition.cookies.off('changed',cookieChange));
  timers.push(setInterval(()=>{
    if(inspectedCookie&&foreground()&&views.has(active)&&siteURL(views.get(active).webContents.getURL())&&!sessionCheck){inspectedCookie=false;void inspectSession();}
  },1000));
  if(qa){const qaFile=path.join(p.dir,'qa-ui.json');
    const evaluate=async()=>{const result=await win.webContents.executeJavaScript('({width:document.getElementById("rail").getBoundingClientRect().width,address:!!document.getElementById("address"),tabs:!!document.getElementById("tabs"),controls:[...document.querySelectorAll("[data-op]")].map(b=>b.dataset.op)})');save(qaFile,{...result,pid:process.pid,version:settings.version,visible:win.isVisible(),embedded:views.size,native:true});};await evaluate();
    timers.push(setInterval(()=>{if(fs.existsSync(path.join(p.dir,'qa-close')))app.quit();},250));}
}
app.on('will-quit',()=>{if(didQuit)return;didQuit=true;fs.unwatchFile(themePath,broadcast);nativeTheme.off('updated',broadcast);if(life(p)?.pid===process.pid)fs.rmSync(path.join(p.dir,'window.json'),{force:true});timers.forEach(clearInterval);relay?.close();const lock=path.join(p.dir,'session.lock');if(fs.existsSync(lock)&&fs.readFileSync(lock,'utf8')===String(process.pid))fs.unlinkSync(lock);});
boot().catch(e=>{save(path.join(p.dir,'last-error.json'),{error:e.message});app.exit(1);});
