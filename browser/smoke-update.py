"""Verify the installed Windows update flow with a local release fixture and invisible windows."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser()
parser.add_argument("installer", type=Path)
parser.add_argument("evidence", type=Path)
parser.add_argument("--previous-installer", type=Path, help="Use the real previous full installer instead of a version-renamed fixture")
parser.add_argument("--expected-previous-sha256", help="Verify the released baseline digest before running the installer")
parser.add_argument("--no-screenshots", action="store_true", help="Skip Edge screenshot capture; still write the JSON receipt")
args = parser.parse_args()
installer = args.installer.resolve(strict=True)
evidence = args.evidence.resolve()
evidence.mkdir(exist_ok=True, parents=True)
root = Path(tempfile.mkdtemp(prefix="mdy-browser-qa-update-")).resolve()
env = {**os.environ, "MDY_BROWSER_HOME": str(root), "CODEX_HOME": str(root / "qa-codex"), "MDY_QA_HIDDEN":"1"}
Path(env['CODEX_HOME']).mkdir(exist_ok=True)
flags = subprocess.CREATE_NO_WINDOW
print("Isolated install:", root, flush=True)


def run(*command):
    return subprocess.run(command, env=env, creationflags=flags, capture_output=True,
                          encoding="utf-8", timeout=90, check=True)


def read(file):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def wait_for(check, timeout=65):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(0.3)
    raise RuntimeError("Timed out. Test files: " + str(root))


def hidden(version_dir, account):
    return subprocess.Popen([version_dir / "engine/MDYWorkspace.exe", version_dir / "browser/desktop",
                             account, "--smoke"], env=env, creationflags=flags,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


initial_installer = args.previous_installer.resolve(strict=True) if args.previous_installer else installer
if args.expected_previous_sha256:
    assert args.previous_installer, 'An official baseline installer path is required with --expected-previous-sha256'
    with initial_installer.open('rb') as f:
        assert hashlib.file_digest(f, 'sha256').hexdigest() == args.expected_previous_sha256.lower(), 'Baseline digest mismatch'
run(initial_installer, "--test-install")
# Repeat with a live account lock; both regular and updater paths must succeed without touching the session.
lock=root/'profiles'/'installation-fixture'/'session.lock'
lock.parent.mkdir(parents=True);lock.write_text(str(os.getpid()))
run(initial_installer,"--test-install")
run(initial_installer,"--test-install","--update")
assert lock.exists()
lock.unlink()
assert 'mdy-workspace' in (Path(env['CODEX_HOME'])/'config.toml').read_text(encoding='utf-8')
assert read(root/'mcp-config.json')['mcpServers']['mdy-workspace']['command']==str(root/'CodexBridge.exe')
installed = (root / "current").read_text().strip()
version = installer.name.removeprefix('MDY-Plan-Browser-').removesuffix('-win-x64.exe') if args.previous_installer else installed
personal = root / "personal-preferences.json"
personal.write_text(json.dumps({"text":"保留我的数字回复","share":False,"revision":7,"repository":"jiang-dongwei/MDY","sync":"仅本机"},ensure_ascii=False),encoding="utf-8")
personal_before = personal.read_bytes()
legacy = root / 'feedback' / 'jiang-dongwei' / 'MDY'
legacy.mkdir(parents=True)
now = int(time.time() * 1000)
signal = {'group':'records','category':'readback-mismatch','version':'0.9.10','count':2,'last':now}
signal_id = hashlib.sha256(b'["records","readback-mismatch","0.9.10"]').hexdigest()
legacy_state = {'auto':{'enabled':True,'authorization':'token','completed':10,'signals':{signal_id:signal}},
                'drafts':{'fixture-only':{'title':'Pending offline QA','body':'Must remain local and unchanged','status':'prepared'}}}
(legacy / 'state.json').write_text(json.dumps(legacy_state),encoding='utf-8')
(legacy / 'auth.json').write_text('{"sealed":"offline-fixture-not-a-credential"}',encoding='utf-8')
legacy_before = {p.name:p.read_bytes() for p in legacy.iterdir()}


def assert_legacy_untouched():
    assert {p.name:p.read_bytes() for p in legacy.iterdir()} == legacy_before

current_dir = root / "versions" / version
if args.previous_installer:
    old = installed
    assert old != version
    old_dir = root / "versions" / old
else:
    old = "0.8.9"
    old_dir = root / "versions" / old
    assert current_dir.parent.resolve() == (root / "versions").resolve()
    current_dir.rename(old_dir)
    settings_file = old_dir / "browser/settings.json"
    settings = read(settings_file)
    settings["version"] = old
    settings_file.write_text(json.dumps(settings), encoding="utf-8")
    (root / "current").write_text(old)
    (old_dir / "ready").write_text(old)
account = json.loads(run(old_dir / "runtime/node.exe", old_dir / "browser/cli.mjs", "add", "后台更新测试").stdout)["id"]
profile = root / "profiles" / account
profile_before = read(profile / "profile.json")
tag = "browser-v" + version
component = next(installer.parent.glob("MDY-Components-" + version + "-*-win-x64.exe"))
with component.open("rb") as f:
    sha = hashlib.file_digest(f, "sha256").hexdigest()
release = {"tag_name": tag, "body": "后台更新测试\n<!-- mdy-update "+component.name+" "+sha+" "+str(component.stat().st_size)+" -->", "assets": [{
    "name": installer.name, "size": installer.stat().st_size, "digest": "sha256:"+"a"*64,
    "browser_download_url": "https://github.com/jiang-dongwei/MDY/releases/download/"+tag+"/"+installer.name}]}
# Only the disposable previous-version fixture intercepts GitHub transport and suppresses relaunch.
main_file = old_dir / "browser/desktop/main.mjs"
source = main_file.read_text(encoding="utf-8")
probe = r"""
    if(!hidden){
    if(win.isVisible())throw Error('测试窗口应隐藏');
    const enabledTest=createProfile('自动登录测试 A'),disabledTest=createProfile('自动登录测试 B');
    saveLogin(enabledTest,{account:'offline-qa-a',password:'offline-password-qa',enabled:true});
    saveLogin(disabledTest,{account:'offline-qa-b',password:'offline-password-qa',enabled:false});
    if(loginInfo(disabledTest).enabled||!loginInfo(disabledTest).saved)throw Error('关闭自动登录时密码记录错误');
    const credPath=path.join(enabledTest.dir,'terminal');
    if(fs.readdirSync(credPath).some(f=>fs.readFileSync(path.join(credPath,f),'utf8').includes('offline-password-qa')))throw Error('明文密码');
    saveLogin(p,{account:'offline-qa-b',password:'offline-password-qa',enabled:false});
    const mismatched=await identity.inspect();
    if(mismatched.verified||mismatched.session!=='identity_mismatch')throw Error('Wrong existing session accepted');
    await identity.requireVerified().then(()=>{throw Error('Expected refusal');},()=>{});
    await actions('account',p.id);
    if(!(await identity.inspect()).verified)throw Error('Current window switch failed');
    launchEnabled();
    for(let i=0;i<150&&!life(enabledTest);i++)await new Promise(ok=>setTimeout(ok,100));
    if(!life(enabledTest)?.hidden||life(disabledTest))throw Error('自动启动账号不匹配');
    const selection=await actions('connect',[p.id,enabledTest.id]);
    if(read(path.join(home,'workspace-access.json')).ids.length!==2)throw Error('账号选择未生效');
    await actions('account',enabledTest.id);
    await actions('account',p.id);
    const credentials=read(path.join(enabledTest.dir,'connection.json'));
    let loginVerified=false;
    for(let i=0;i<24;i++){
      const {jobId}=await call(credentials,'xutu_status',{});
      if(jobId && (await receipt(credentials,jobId)).result?.session==='already_logged_in'){loginVerified=true;break;}
      await new Promise(ok=>setTimeout(ok,250));
    }
    if(!loginVerified)throw Error('Synthetic account did not automatically sign in');
    save(path.join(enabledTest.dir,'exit-background.json'),{pid:life(enabledTest).pid});
    for(let i=0;i<100&&life(enabledTest);i++)await new Promise(ok=>setTimeout(ok,100));

    const step=name=>save(path.join(home,'guide-qa.json'),{name});step('DOM');
    const originalTab=active;
    const sitePage=views.get(originalTab).webContents;
    await sitePage.executeJavaScript('document.body.append("界".repeat(140000))');
    await actions('copyDom');
    const expectedDom=await sitePage.executeJavaScript('document.documentElement.outerHTML');
    if(qaClipboard!==expectedDom||expectedDom.length<=131072)throw Error('Raw DOM text differs');
    if(await terminal.run(originalTab,'return globalThis.__xutuExportCache?.size'))throw Error('DOM export handle retained');
    const originalCount=views.size;
    step('open guide');await actions('panel','guide');
    const ui=panel.webContents;
    await ui.executeJavaScript('show("guide")');
    if(await ui.executeJavaScript('typeof guideOpen!=="undefined"')){
      if(await ui.executeJavaScript('document.querySelectorAll("#body img").length'))throw Error('Guide should be text only');
      for(const key of Object.keys(guidePhrases)){
        await ui.executeJavaScript('document.querySelector("[data-phrase='+key+']").onclick()');
        if(qaClipboard!==guidePhrases[key])throw Error('Copied different guide phrase');
      }
    }else{
    for(const topic of ['账号','连接','对话','功能']){
      step(topic);await ui.executeJavaScript('guideSection='+JSON.stringify(topic)+';show("guide")');
      const loaded=await ui.executeJavaScript('Promise.all([...document.images].map(img=>img.complete ? img.naturalWidth>0 : new Promise(ok=>{img.onload=()=>ok(true);img.onerror=()=>ok(false)}))).then(rs=>rs.every(Boolean))');
      if(!loaded)throw Error('Guide screenshot did not load');
      const examples=await ui.executeJavaScript('[...document.querySelectorAll("[data-phrase]")].map(b=>b.dataset.phrase)');
      for(const key of examples){
        step(key);await ui.executeJavaScript('document.querySelector("[data-phrase='+key+']").onclick()');
        if(qaClipboard!==guidePhrases[key])throw Error('Copied different guide phrase');
      }
    }
    step('reopen');hidePanel();await actions('panel','guide');await ui.executeJavaScript('show("guide")');
    if(!await ui.executeJavaScript('document.querySelector(".guide-topics [aria-pressed=true]").textContent==="功能" && document.querySelector("#body").textContent.includes("Ctrl+V")'))throw Error('Guide lost topic');
    }
    if(active!==originalTab||views.size!==originalCount)throw Error('Guide replaced working tab');
    hidePanel();
    step('repo');await actions('github');const repoTab=active;
    const repoContents=views.get(repoTab).webContents;
    if(!repoContents.getURL())await new Promise(ok=>{repoContents.once('did-navigate',ok);repoContents.once('did-fail-load',ok);});
    const beforeRejected=qaClipboard;
    await actions('copyDom').then(()=>{throw Error('Unexpected third-party export');},()=>{});
    if(qaClipboard!==beforeRejected)throw Error('Rejected copy changed clipboard');
    await actions('github');
    if(active!==repoTab||!repoContents.getURL().startsWith('https://github.com/'+settings.repository))throw Error('GitHub tab did not open or reuse repository');
    await actions('closeTab',repoTab);
    if(active!==originalTab)throw Error('GitHub tab did not restore original');
    const initial=active;
    step('navigation');await actions('newTab');
    const newPage=views.get(active).webContents;
    if(!newPage.getURL())await new Promise(ok=>newPage.once('did-navigate',ok));
    if(newPage.getURL()!=='https://www.google.com/')throw Error('New tab homepage mismatch');
    const localServer=(await import('node:http')).createServer((_req,res)=>res.end('<title>Browser QA</title>'));
    await new Promise(ok=>localServer.listen(0,'127.0.0.1',ok));
    const base='http://127.0.0.1:'+localServer.address().port;
    const wc=views.get(active).webContents;
    async function nav(url){const loaded=new Promise(ok=>{const listener=()=>{if(wc.getURL()===url){wc.off('did-finish-load',listener);ok();}};wc.on('did-finish-load',listener);});await actions('navigate',url);await loaded;}
    await nav(base+'/one');await nav(base+'/two');
    if(!model().tabs.find(t=>t.id===active).back)throw Error('History missing: '+JSON.stringify(wc.navigationHistory.getAllEntries().map(e=>e.url)));
    const navigated=new Promise(ok=>wc.once('did-navigate',ok));await actions('back');await navigated;
    if(wc.getURL()!==base+'/one')throw Error('History did not navigate');
    await actions('closeTab',active);localServer.close();if(active!==initial)throw Error('Original tab not restored');
    step('accounts');
    openPanel('accounts',false);
    if(await panel.webContents.executeJavaScript('!cards.has("add")')){
      await panel.webContents.executeJavaScript('api("state").then(draw).then(()=>show("accounts"))');
      if(!await panel.webContents.executeJavaScript('document.querySelectorAll(".account-row").length>=2'))throw Error('Account list did not render');
      await panel.webContents.executeJavaScript('show("login")');
      if(!await panel.webContents.executeJavaScript('!!document.querySelector("#body input[type=password]")'))throw Error('Account login lost password masking');
    }else{
    await panel.webContents.executeJavaScript('api("state").then(draw).then(()=>show("add"))');
    await panel.webContents.executeJavaScript('(()=>{const inputs=document.querySelectorAll("#body input");inputs[0].value="draft-fixture";inputs[0].dispatchEvent(new Event("input"));inputs[1].value="fixture-only";inputs[1].dispatchEvent(new Event("input"));})()');
    hidePanel();openPanel('accounts',false);
    await panel.webContents.executeJavaScript('show("accounts")');
    if(!await panel.webContents.executeJavaScript('document.querySelectorAll(".account-row").length===3 && document.querySelector(".current-account").textContent==="当前"'))throw Error('Account list did not reopen');
    await panel.webContents.executeJavaScript('api("accounts").then(rows=>{selected=rows.find(a=>a.account==="offline-qa-b");return show("edit");})');
    if(!await panel.webContents.executeJavaScript('document.querySelector("#body input").value==="offline-qa-b" && document.querySelector("#body input").readOnly && !document.querySelector("#body input[type=checkbox]").checked'))throw Error('Wrong account identity or automatic login setting');
    await panel.webContents.executeJavaScript('show("add")');
    if(!await panel.webContents.executeJavaScript('document.querySelector("#body input").value==="draft-fixture"&&document.querySelector("#body input[type=password]").value==="fixture-only"'))throw Error('Draft lost');
    }
    step('updates');
    hidePanel();
    await updates();
    openPanel('updates',false);
    if(prompting)throw Error('Hidden update interrupted user');
    await panel.webContents.executeJavaScript('api("state").then(draw).then(()=>show("updates"))');
    const proof=await panel.webContents.executeJavaScript('({text:document.getElementById("body").textContent,badge:document.getElementById("updateKey").classList.contains("has-update")})');
    if(!proof.badge||!proof.text.includes('立即重启')||win.isVisible())throw Error('后台更新提示验证失败');
    save(path.join(home,'update-proof.json'),{...proof,visible:win.isVisible()});
    await new Promise(ok=>setTimeout(ok,300));
    // Render the panel's actual DOM and stylesheet in a hidden window for a reproducible preview.
    hidePanel();maybeNotify(true);
    if(!prompting)throw Error('First foreground reminder missing');
    await actions('dismissNotice');maybeNotify(true);
    if(prompting)throw Error('Reminder ignored snooze');
    const reminderFile=path.join(home,'last-update-notice.json');
    save(reminderFile,{version:release.version,next:Date.now()-1});maybeNotify(true);
    if(!prompting||win.isVisible())throw Error('Repeat update reminder failed');
    await new Promise(ok=>setTimeout(ok,100));
    const shellStyles="(()=>{const css=s=>getComputedStyle(document.querySelector(s));return [css('#caption').backgroundColor,css('#address').color,css('#address').borderTopColor,css('#rail').backgroundColor]})()";
    const popupStyles="(()=>{const css=s=>getComputedStyle(document.querySelector(s));return [css('#dismiss').backgroundColor,css('#drawer').backgroundColor,css('#drawer header').borderBottomColor,css('#message').color]})()";
    const snapshots=[];
    const palettes=typeof themes==='undefined'?themeSamples:themes;
    for(const theme of palettes){
      await actions('theme',theme.id);
      // A following renderer request runs after the state broadcast in each view.
      const shell=await win.webContents.executeJavaScript(shellStyles);
      const popup=await panel.webContents.executeJavaScript(popupStyles);
      const rgb='rgb('+theme.tint.slice(1).match(/../g).map(v=>parseInt(v,16)).join(', ')+')';
      if(shell[0]!==rgb||shell[3]!==rgb||popup[0]!==rgb)throw Error('Inconsistent caption, rail or popup: '+theme.id);
      snapshots.push([...shell,...popup]);
    }
    if(!snapshots[0].every((_,index)=>new Set(snapshots.map(colors=>colors[index])).size===palettes.length))throw Error('Control did not change across themes');
    const geometry=await win.webContents.executeJavaScript('({caption:document.querySelector("#caption").offsetHeight, toolbar:document.querySelector("#chrome").getBoundingClientRect().bottom,rail:document.querySelector("#rail").getBoundingClientRect().top})');
    if(geometry.caption!==captionHeight||geometry.toolbar!==geometry.rail||geometry.rail!==views.get(active).getBounds().y)throw Error('Window chrome overlaps site');
    await actions('theme','coral');
    const markup=await panel.webContents.executeJavaScript('document.documentElement.outerHTML');

    const css=fs.readFileSync(path.join(dir,'rail.css'),'utf8');
    const html=markup.replace(/<meta[^>]*http-equiv[^>]*>/i,'').replace(/<link[^>]+>/,'<style>'+css+'</style>').split('<script')[0]+'</body></html>';
    fs.writeFileSync(path.join(home,'update.html'),html);
    const shellMarkup=await win.webContents.executeJavaScript('document.documentElement.outerHTML');
    const shellHtml=shellMarkup.replace(/<meta[^>]*http-equiv[^>]*>/i,'').replace(/<link[^>]+>/,'<style>'+css+'</style>').split('<script')[0]+'</body></html>';
    fs.writeFileSync(path.join(home,'shell.html'),shellHtml);
    if(model().theme.id!=='coral')throw Error('Palette not saved');
    if(await views.get(active).webContents.executeJavaScript('!!document.querySelector("[data-theme]") || !!document.documentElement.style.getPropertyValue("--accent")'))throw Error('Shell theme leaked into website');
    await panel.webContents.executeJavaScript('if(typeof guideSection!=="undefined")guideSection="对话"');
    for(const key of ['guide','settings','accounts','connect','preferences']){
      await panel.webContents.executeJavaScript('show('+JSON.stringify(key)+')');
      const dom=await panel.webContents.executeJavaScript('(()=>{const copy=document.documentElement.cloneNode(true);const flags=[...document.querySelectorAll("input[type=checkbox]")];copy.querySelectorAll("input[type=checkbox]").forEach((n,i)=>n.toggleAttribute("checked",flags[i].checked));return copy.outerHTML;})()');
      fs.writeFileSync(path.join(home,key+'.html'),dom.replace(/<meta[^>]*http-equiv[^>]*>/i,'').replace(/<link[^>]+>/,'<style>'+css+'</style>').split('<script')[0]+'</body></html>');
    }
    await panel.webContents.executeJavaScript('(()=>{const t=document.querySelector("textarea");t.value="fixture-only";t.dispatchEvent(new Event("input"));})()');
    hidePanel();openPanel('preferences',false);await panel.webContents.executeJavaScript('show("preferences")');
    if(!await panel.webContents.executeJavaScript('document.querySelector("textarea").value==="fixture-only"'))throw Error('偏好草稿丢失');
    hidePanel();
    await win.webContents.executeJavaScript('document.querySelector("#updateKey").click()');
    await panel.webContents.executeJavaScript(`(async()=>{
      for(let i=0;i<40;i++){
        const button=document.querySelector('#body button.primary');
        if(button?.textContent==='立即重启'){button.click();return;}
        await new Promise(ok=>setTimeout(ok,50));
      }
      throw Error('Sidebar update button did not appear');
    })()`);
    }
"""
candidate_probe = r"""
    if(!hidden){
    const flagFile=path.join(home,'candidate-smoke.json');
    if(win.isVisible())throw Error('QA window is visible');
    const chrome=await win.webContents.executeJavaScript(`(() => {
      const rail=document.querySelector('#rail');
      return {width:rail.getBoundingClientRect().width,controls:[...rail.querySelectorAll('button')].map(b=>b.dataset.op)};
    })()`);
    if(chrome.width!==52||chrome.controls.join()!=='connect,accounts,preferences,copyDom,guide,updates,settings,github')throw Error('Unexpected rail controls');
    if(newerThanLegacyAppearance){
      if(model().theme.id!=='coral'||model().theme.mode!=='light')throw Error('Legacy palette did not migrate to daytime');
      if(read(themePath).theme!=='coral')throw Error('Legacy palette changed on disk');
    }
    const retiredOps=[['feedback',{action:'status'}],['feedbackToggle',true],['panel','feedback']];
    if(newerThanLocalPreferences)retiredOps.push(['prefsRetry',null],['prefsToken','fixture-only']);
    for(const [op,val] of retiredOps){
      await win.webContents.executeJavaScript('window.desk.action('+JSON.stringify(op)+','+JSON.stringify(val)+').then(()=>false,()=>true)').then(denied=>{
        if(!denied)throw Error('Removed IPC is still callable');
      });
    }
    openPanel('guide',false);
    await panel.webContents.executeJavaScript('if(typeof guideSection!=="undefined")guideSection="功能";show("guide")');
    if(await panel.webContents.executeJavaScript('/反馈|上报|mdy_feedback|上传回报|总结并/.test(document.querySelector("#body").textContent)'))throw Error('Retired guide text');
    if(await panel.webContents.executeJavaScript('typeof guideOpen!=="undefined"')){
      const ui=panel.webContents;
      if(await ui.executeJavaScript('document.querySelectorAll("#body img").length'))throw Error('Guide should be text only');
      if(await ui.executeJavaScript('document.querySelectorAll("[data-phrase]").length')!==Object.keys(guidePhrases).length)throw Error('Missing guide phrases');
      openPanel('accounts',false);await ui.executeJavaScript('api("state").then(draw).then(()=>show("accounts"))');
      if(!await ui.executeJavaScript('[...document.querySelectorAll(".account-row")].every(row=>[...row.querySelectorAll("button")].map(b=>b.textContent).join() === "进入,登出") && [...document.querySelectorAll("#body button")].some(b=>b.textContent==="新增")'))throw Error('Missing per-account controls');
      openPanel('connect',false);await ui.executeJavaScript('show("connect")');
      const layout=await ui.executeJavaScript(`(()=>{
        const rows=[...document.querySelectorAll('.connection-account')];
        if(!rows.length)return false;
        const footer=document.querySelector('.connection-footer');
        if(!footer)return rows.every(row=>[...row.querySelectorAll('button:not([hidden])')].map(b=>b.textContent).join()==='设置,一键连接');
        if(!rows.every(row=>row.querySelector('.connection-main').hidden&&row.querySelector('.connection-heading button').textContent==='设置'))return false;
        if([...document.querySelectorAll('#body button')].filter(b=>b.textContent==='一键连接').length!==1||!footer.querySelector('.primary'))return false;
        rows[0].querySelector('.connection-heading button').click();
        return !rows[0].querySelector('.connection-main').hidden&&rows[0].querySelector('input').type==='password';
      })()`);
      if(!layout)throw Error('Missing per-account connection controls');
    }
    openPanel('preferences',false);
    await panel.webContents.executeJavaScript('show("preferences")');
    const preferenceView=await panel.webContents.executeJavaScript(`({text:document.querySelector('#body textarea').value,
      notice:document.querySelector('#body').textContent,inputs:document.querySelectorAll('#body input').length,
      share:document.querySelector('#body input[type=checkbox]')?.checked})`);
    if(preferenceView.text!=='保留我的数字回复' || (newerThanLocalPreferences
      ? preferenceView.share!==undefined||!preferenceView.notice.includes('仅保存在本机，不会上传')
      : preferenceView.share!==false))throw Error('Preference editor or saved choice lost');
    hidePanel();
    save(path.join(home,'workspace-access.json'),{ids:[p.id]});
    const loggedOut=await actions('connectSession',p.id);
    if(loggedOut.verified||loggedOut.session!=='logged_out')throw Error('Expected saved account without site session');
    const verified=await actions('connectLogin',p.id);
    if(!verified.verified||verified.username!=='offline-qa-b'||verified.actor!=='QA offline-qa-b')throw Error('Saved-account login was not read back');
    save(flagFile,{stage:fs.existsSync(flagFile)?2:1,loggedOut:loggedOut.session,verified:verified.verified});
    }
"""
offline_guard = r"""
  if(qa){
    app.commandLine.appendSwitch('disable-background-networking');
    app.commandLine.appendSwitch('disable-component-update');
    const originalFetch=globalThis.fetch;
    globalThis.fetch=async (address,options)=>{
      const url=new URL(address.url||address);
      if(url.hostname==='127.0.0.1')return originalFetch(address,options);
      if(options?.method&&options.method!=='GET'||/\/issues\b|\/v1\/feedback\b/.test(url.pathname)){
        save(path.join(home,'unexpected-network.json'),{method:options?.method||'GET',host:url.hostname});
        throw Error('Unexpected offline network request');
      }
      return new Response('',{status:503});
    };
    const legacyRoot=path.join(home,'feedback').toLowerCase();
    for(const method of ['existsSync','readFileSync','openSync','statSync','readdirSync']){
      const original=fs[method];fs[method]=function(file,...rest){
        if(typeof file==='string'&&path.resolve(file).toLowerCase().startsWith(legacyRoot)){
          save(path.join(home,'unexpected-legacy-access.json'),{method});
          throw Error('Legacy feedback state must not be accessed');
        }
        return original.call(this,file,...rest);
      };
    }
  }
"""
login_fixture = r"""
  if(qa){
    let username='wrong-fixture';
    const loginPage='<form id="cloudLoginForm" method="post"><input name="account"><input name="password" type="password"><button>Login</button></form><script>cloudLoginForm.onsubmit=async e=>{e.preventDefault();await fetch("/qa-login",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(cloudLoginForm)))});};</script>';
    session.fromPartition('persist:plan').protocol.handle('https',async req=>{
      const url=new URL(req.url);
      if(url.hostname==='plan.fpgabbs.cn'&&url.pathname==='/api/login'){
        const form=await req.json();
        if(['offline-qa-a','offline-qa-b'].includes(form.username)&&form.password==='offline-password-qa')username=form.username;
        else return Response.json({error:'bad credentials'},{status:401});
      }
      if(url.pathname.startsWith('/api/'))return Response.json({actor:'QA '+username,username});
      return new Response(url.hostname==='plan.fpgabbs.cn'?loginPage:'<title>Repository</title>',{headers:{'Content-Type':'text/html'}});
    });
  }
"""
replacements = [
    ("let repositoryTab;", "let qaClipboard;let repositoryTab;"),
    ("clipboard.writeText(guidePhrases[value]);", "qaClipboard=guidePhrases[value];"),
    ("clipboard.writeText(html);", "qaClipboard=html;"),
    ("  win=new BrowserWindow(", login_fixture+"  win=new BrowserWindow("),
    ("release=await checkUpdates();", "release=await checkUpdates(undefined,async url=>url==='https://raw.githubusercontent.com/jiang-dongwei/MDY/main/browser/distribution/release.json'?Response.json(" + json.dumps(release) + "):new Response('',{status:403}));"),
    ("download(release,path.join(home,'downloads'))", "download(release,path.join(home,'downloads'),async url=>{if(url!==" + json.dumps('https://raw.githubusercontent.com/jiang-dongwei/MDY/'+tag+'/browser/distribution/windows-update.exe') + ")throw Error('Unexpected component URL');return new Response((await import('node:stream')).Readable.toWeb(fs.createReadStream(" + json.dumps(str(component)) + ")));})"),
    ("spawn(file,['--update','--wait-pid'", "spawn(file,['--test-install','--update','--wait-pid'"),
    ("await evaluate();", "await evaluate();" + probe),
]
if args.previous_installer:
    replacements.extend([
        # The real installer requires --restart to acknowledge --handoff. This
        # fixture defers relaunch until the candidate's offline hooks are in place.
        ("String(process.pid),'--restart','--handoff',token", "String(process.pid)"),
        ("child.once('spawn',resolve);child.once('error',reject);", "child.once('spawn',()=>{fs.writeFileSync(accepted,'');resolve();});child.once('error',reject);"),
        ('boot().catch(e=>', offline_guard+'\nboot().catch(e=>'),
    ])
for before, after in replacements:
    assert source.count(before) == 1, before
    source = source.replace(before, after)
main_file.write_text(source, encoding="utf-8")
gateway = subprocess.Popen([root / "CodexBridge.exe","--mcp","workspace"],env=env,creationflags=flags,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8")
def request(method,seq,params=None):
    gateway.stdin.write(json.dumps({"jsonrpc":"2.0","id":seq,"method":method,**({"params":params} if params else {})})+"\n")
    gateway.stdin.flush()
    for line in gateway.stdout:
        reply=json.loads(line)
        if reply.get('method')=='notifications/tools/list_changed': tool_changes.append(reply)
        if reply.get("id")==seq: return reply["result"]
    raise RuntimeError("Stable MCP exited")

def request_tool(name, arguments, seq):
    response=request('tools/call',seq,{'name':name,'arguments':arguments})
    assert not response.get('isError'), response
    return json.loads(response['content'][0]['text'])
tool_changes=[]
assert request("initialize",1)["serverInfo"]["version"] == old
old_tools = {t['name']:t for t in request('tools/list',11)['tools']}
codex_before=(Path(env['CODEX_HOME'])/'config.toml').read_bytes()
child = hidden(old_dir, account)
try:
    def version_switched():
        try:
            return (root / "current").read_text().strip() == version
        except FileNotFoundError:
            return False
    wait_for(lambda: version_switched() or (profile / "last-error.json").exists())
    if (profile / "last-error.json").exists():
        raise RuntimeError(read(profile / "last-error.json"))
    child.wait(15)
    assert personal.read_bytes()==personal_before
    new_tools = {t['name']:t for t in request('tools/list',3)['tools']}
    # The original transport remains open. Check both the refresh and a stale client's explicit old call before re-initializing.
    for i in range(50):
        if tool_changes: break
        time.sleep(0.1)
        request('ping',100+i)
    assert tool_changes, 'Hot update did not notify original MCP connection'
    assert {'mdy_read_batch','mdy_batch','mdy_receipt','mdy_preferences'}.issubset(new_tools), sorted(new_tools)
    assert 'mdy_feedback' not in new_tools
    retired=request('tools/call',200,{'name':'mdy_feedback','arguments':{'action':'submit','draftId':'fixture-only','approval':'1'}})
    assert retired.get('isError') and '未知工具' in retired['content'][0]['text'], retired
    init=request("initialize",2)
    assert init["serverInfo"]["version"] == version and "保留我的数字回复" in init["instructions"]
    if version == '0.9.13':
        assert not any(word in init['instructions'] for word in ['总结并', '上传回报', '提交回报'])
    prefs=request_tool('mdy_preferences',{'action':'read'},201)
    local_preferences = tuple(map(int, version.split('.'))) >= (0,9,15)
    if local_preferences:
        assert {key:prefs.get(key) for key in ('text','revision','destination')}=={'text':'保留我的数字回复','revision':7,'destination':'仅本机'}, prefs
    else:
        assert prefs['text']=='保留我的数字回复' and prefs['revision']==7 and not prefs['share'], prefs
    assert_legacy_untouched()
    assert 'site.permissions' in new_tools['mdy_site']['inputSchema']['properties']['op']['enum']
    if args.previous_installer:
        if tuple(map(int,old.split('.'))) < (0,9,11):
            assert 'mdy_read_batch' not in old_tools
        if old == '0.9.10':
            assert {'mdy_batch','mdy_receipt','mdy_feedback'}.issubset(old_tools)
            assert 'site.permissions' in old_tools['mdy_site']['inputSchema']['properties']['op']['enum']
        assert b'mdy-workspace' in codex_before
    if version == '0.9.13':
        assert {'records.requestPage','records.boardPage','records.projectCodex','records.commissionSummary'}.issubset(
            new_tools['mdy_records']['inputSchema']['properties']['op']['enum'])
    assert (root / "previous").read_text().strip() == old
    assert read(profile / "profile.json") == profile_before
    assert read(root / "update-proof.json")["visible"] is False
    print("Hidden update prompt and real installer switch verified:", old, "->", version, flush=True)
finally:
    if child.poll() is None:
        (profile / "qa-close").touch()
        try: child.wait(8)
        except subprocess.TimeoutExpired: child.terminate()
(profile / "qa-close").unlink(missing_ok=True)
old_pid=child.pid
def verify_relaunch():
    wait_for(lambda: (profile / "qa-ui.json").exists() and read(profile / "qa-ui.json").get("version")==version and read(profile / "qa-ui.json").get("pid")!=old_pid)
    assert not read(profile / "qa-ui.json")["visible"]
    assert read(profile / 'qa-ui.json')['controls']==['connect','accounts','preferences','copyDom','guide','updates','settings','github']
    status = json.loads(run(current_dir / "runtime/node.exe", current_dir / "browser/cli.mjs", "status", account).stdout)
    assert status.get("ok", True) and ("5.4.0" in str(status) or status.get("status")), status
    print("Installed browser relaunch and status:", status, flush=True)
if not args.previous_installer:
    try: verify_relaunch()
    finally:
        (profile / "qa-close").touch()
        wait_for(lambda: not list((root/"profiles").glob("*/session.lock")))
if args.previous_installer:
    # Instrument only the disposable installed copy. The synthetic HTTPS handler prevents real sign-in.
    candidate_main=current_dir/'browser/desktop/main.mjs'
    source=candidate_main.read_text(encoding='utf-8')
    test_login=login_fixture.replace("let username='wrong-fixture';", "let username='';").replace(
        "if(url.pathname.startsWith('/api/'))return Response.json", """if(url.pathname==='/api/session'&&!username)return Response.json({}, {status:401});
      if(url.hostname==='plan.fpgabbs.cn'&&url.pathname==='/api/records/list-summary')return Response.json({}, {status:503});
      if(url.hostname==='plan.fpgabbs.cn'&&url.pathname==='/api/records/tasks'){
        if(req.method!=='GET'||url.searchParams.get('page')!=='2'||url.searchParams.get('size')!=='1'||url.searchParams.get('columnSort')!=='2:desc'||
           url.searchParams.get('columns')!==JSON.stringify({2:['A','B'],5:['']}))return new Response('wrong grid query',{status:400});
        return Response.json({items:[{id:'fixture-task'}],page:2,pageSize:1,total:9,facets:{2:['A','B','C']},sums:{minutes:123}});
      }
      if(url.hostname==='plan.fpgabbs.cn'&&url.pathname==='/api/records/project-todos'){
        if(!url.search)return Response.json({rows:[{projectId:'fixture'}]});
        if(req.method!=='GET'||url.searchParams.get('projectNumber')!=='FIXTURE-PROJECT'||url.searchParams.get('pendingOnly')!=='1'||
           url.searchParams.get('columns')!==JSON.stringify({2:['QA handler'],3:['QA role']}))return new Response('wrong todos query',{status:400});
        return Response.json({items:[{projectId:'fixture'}],total:7,pending:2,page:1,pageSize:100,handlerSummary:[{handler:'QA handler',total:2}]});
      }
      if(url.pathname.startsWith('/api/'))return Response.json""")
    assert source.count('  win=new BrowserWindow(')==1 and source.count('await evaluate();')==1
    candidate_main.write_text(source.replace('  win=new BrowserWindow(',test_login+'  win=new BrowserWindow(')
        .replace('boot().catch(e=>',offline_guard+'\nboot().catch(e=>').replace('await evaluate();','await evaluate();'+
            '\n    const newerThanLocalPreferences='+json.dumps(local_preferences)+';\n'+
            '    const newerThanLegacyAppearance='+json.dumps(tuple(map(int,version.split('.')))>=(0,9,16))+';\n'+candidate_probe),encoding='utf-8')
    proof=root/'candidate-smoke.json'
    for stage in [1,2]:
        (profile/'qa-close').unlink(missing_ok=True)
        child=None
        if stage == 1:
            # Use the fixed launcher after adding synthetic transport hooks, so no uninstrumented
            # release build can open a live session or contact the production site during the test.
            with subprocess.Popen([root / 'MDYPlan.exe'],env=env,creationflags=flags,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) as launcher:
                assert launcher.wait(20)==0
        else:
            child=hidden(current_dir,account)
        try:
            wait_for(lambda: (proof.exists() and read(proof).get('stage')==stage) or (child and child.poll() is not None) or (profile/'last-error.json').exists())
            assert proof.exists() and read(proof).get('stage')==stage,read(profile/'last-error.json')
            if stage == 1:
                verify_relaunch()
                ticket=request_tool('mdy_read_batch',{'accountId':account,'items':[{'op':'records.projectTodos'},{'op':'records.listSummary'},{'op':'site.session'}]},20)
                for seq in range(21,51):
                    result=request_tool('mdy_receipt',{'accountId':account,'jobId':ticket['jobId']},seq)
                    if result['status']=='completed': break
                    time.sleep(0.1)
                assert result['id']==ticket['jobId'] and result['status']=='completed', result
                steps=result['result']['steps']
                assert result['result']['status']=='partial_success' and [s['status'] for s in steps]==['success','failed','success'], result
                assert steps[0]['data']['rows'][0]['projectId']=='fixture' and steps[2]['data']['username']=='offline-qa-b', result
                assert steps[0]['serverVerified'] and steps[2]['serverVerified'], result
                print('Stable installed MCP returned the original read-batch receipt and isolated the injected read failure.',flush=True)
                if version == '0.9.13':
                    ticket=request_tool('mdy_read_batch',{'accountId':account,'items':[
                        {'op':'records.taskPage','params':{'page':2,'size':1,'columns':{'2':['A','B'],'5':['']},'columnSort':'2:desc'}},
                        {'op':'records.projectTodos','params':{'page':1,'projectNumber':'FIXTURE-PROJECT','pendingOnly':True,
                                                            'columns':{'2':['QA handler'],'3':['QA role']}}}]},210)
                    for seq in range(211,241):
                        result=request_tool('mdy_receipt',{'accountId':account,'jobId':ticket['jobId']},seq)
                        if result['status']=='completed': break
                        time.sleep(0.1)
                    assert result['id']==ticket['jobId'] and result['status']=='completed',result
                    assert result['result']['status']=='success',result
                    tasks,todos=(step['data'] for step in result['result']['steps'])
                    assert tasks=={'items':[{'id':'fixture-task'}],'page':2,'pageSize':1,'total':9,'facets':{'2':['A','B','C']},'sums':{'minutes':123}},tasks
                    assert todos['items'][0]['projectId']=='fixture' and todos['total']==7 and todos['pending']==2,todos
                    print('Installed MCP preserved server grid page, total, facets, sums, and separate project pending statistics.',flush=True)
                # Cover at least one interval of the retired 15-second reporter without sending any live traffic.
                time.sleep(16)
        finally:
            (profile/'qa-close').touch()
            if child:
                child.wait(12)
                assert child.returncode==0
            wait_for(lambda: not list((root/'profiles').glob('*/session.lock')))
        assert_legacy_untouched()
        assert not (root/'unexpected-legacy-access.json').exists() and not (root/'unexpected-network.json').exists()
    assert read(proof)=={'stage':2,'loggedOut':'logged_out','verified':True}
    assert personal.read_bytes()==personal_before
    print('Hidden candidate rejects retired UI/IPC, ignores seeded legacy queue, and retains preferences and login.',flush=True)
run(root / "MDYPlan.exe", "--rollback", "--qa-no-launch")
assert (root / "current").read_text().strip() == old and (root / "previous").read_text().strip() == version
assert read(profile / "profile.json") == profile_before
assert request("initialize",4)["serverInfo"]["version"] == old
assert {t['name'] for t in request('tools/list',5)['tools']} == set(old_tools)
assert personal.read_bytes()==personal_before
assert_legacy_untouched()
assert (Path(env['CODEX_HOME'])/'config.toml').read_bytes()==codex_before
gateway.stdin.close()
gateway.wait(10)
edge = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft/Edge/Application/msedge.exe'
if not args.no_screenshots:
    for source,name,width,height in [('guide.html','使用说明.png',332,455),('settings.html','配色.png',332,455),('accounts.html','账号.png',332,420),('preferences.html','偏好.png',332,420),('connect.html','连接.png',332,420),('update.html','更新提示.png',302,250),('shell.html','浏览器控件.png',1050,620)]:
        run(edge,'--headless','--disable-background-networking','--disable-gpu','--no-first-run','--hide-scrollbars','--user-data-dir='+str(root/'capture'), '--window-size='+str(width)+','+str(height),'--screenshot='+str(evidence/name),(root/source).as_uri())
(evidence / "后台更新回执.json").write_text(json.dumps({"原版本（测试样本）": old, "已安装": version, "回滚后": old,
    "更新来源": "隔离夹具：正式备用地址路径、模拟 API 403、本地组件校验；未测试线上传播", "MCP": "原连接收到工具列表变化；批读可发现；旧反馈调用被拒；回滚仅检查旧工具集合，未启动旧浏览器",
    "旧反馈待发数据": "保留原字节；候选两次启动无读取和发送" if args.previous_installer else "保留原字节",
    "工作台筛选": "隔离合成站点：真实安装的 MCP 发送组合筛选及排序，保留分页、total、facets、sums 与待办统计" if args.previous_installer and version=='0.9.13' else "未验证",
    "默认上传提醒": "初始化与指南无提醒；保留个人偏好与原数字确认" if args.previous_installer and version=='0.9.13' else "未验证",
    "窗口隐藏": True, "账号保留": True, "组件包SHA256": sha, "更新面板": read(root / "update-proof.json")}, ensure_ascii=False, indent=2), encoding="utf-8")
print("Rollback and profile persistence verified.", flush=True)
