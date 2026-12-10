"""Windows-only restart smoke: official EXEs, loopback fixtures, real renderer click.

The baseline is extracted by its installer and laid out like a pre-existing
install. The clicked updater is NOT patched. Only the extracted JS is instrumented
for loopback transport and renderer observations; both app versions still boot.
"""

import argparse
import base64
import ctypes
from ctypes import wintypes
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import queue
import re
import shutil
import subprocess
import threading
import time
from urllib.request import Request, urlopen
import uuid


CLICK_TEXT = "立即重启"
PREFERENCE = "Offline restart smoke: preserve my numbered replies."
EDITED_PREFERENCE = "Offline restart smoke: show numbered replies after every save."
SYSTEM = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def read(file):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def write(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    stage = file.with_name(file.name + ".tmp")
    stage.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    for attempt in range(20):
        try:
            stage.replace(file)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(.025)


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def until(label, check, timeout=35):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            result = check()
            if result:
                return result
        except (FileNotFoundError, PermissionError, json.JSONDecodeError):
            pass
        time.sleep(.15)
    raise TimeoutError(label)


class ProcessHandle:
    """A real process handle stays tied to the original process if a PID is reused."""

    def __init__(self, pid):
        self.pid = pid
        self.api = ctypes.WinDLL("kernel32", use_last_error=True)
        self.api.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        self.api.OpenProcess.restype = wintypes.HANDLE
        self.api.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        self.api.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        self.api.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD,
                                                        wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
        self.api.CloseHandle.argtypes = [wintypes.HANDLE]
        self.handle = self.api.OpenProcess(0x100000 | 0x1000, False, pid)
        if not self.handle:
            raise OSError(ctypes.get_last_error(), f"OpenProcess({pid})")

    def exited(self):
        return self.api.WaitForSingleObject(self.handle, 0) == 0

    def image(self):
        size = wintypes.DWORD(32768)
        buf = ctypes.create_unicode_buffer(size.value)
        if not self.api.QueryFullProcessImageNameW(self.handle, 0, buf, ctypes.byref(size)):
            raise OSError(ctypes.get_last_error(), f"Query process image ({self.pid})")
        return Path(buf.value)

    def exit_code(self):
        code = wintypes.DWORD()
        if not self.api.GetExitCodeProcess(self.handle, ctypes.byref(code)):
            raise OSError(ctypes.get_last_error(), f"GetExitCodeProcess({self.pid})")
        return code.value

    def close(self):
        self.api.CloseHandle(self.handle)


class StdioMcp:
    def __init__(self, command, env, directory):
        self.process = subprocess.Popen(command, env=env, cwd=directory,
                                        creationflags=subprocess.CREATE_NO_WINDOW,
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, encoding="utf-8")
        self.messages = queue.Queue()
        self.serial = 0
        self.notifications = []

        def receive():
            try:
                for line in self.process.stdout:
                    self.messages.put(json.loads(line))
            except (ValueError, OSError) as error:
                self.messages.put(error)
            finally:
                self.messages.put(None)

        threading.Thread(target=receive, daemon=True).start()

    def call(self, method, params=None):
        self.serial += 1
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.serial,
                                             "method": method, "params": params or {}}) + "\n")
        self.process.stdin.flush()
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            try:
                reply = self.messages.get(timeout=max(.01, deadline - time.monotonic()))
            except queue.Empty as exc:
                raise TimeoutError(f"MCP did not reply to {method}") from exc
            require(reply is not None, "MCP process closed its output")
            if isinstance(reply, Exception):
                raise RuntimeError("MCP returned unreadable output") from reply
            if reply.get("id") == self.serial:
                require("error" not in reply, f"MCP error: {reply.get('error')}")
                return reply["result"]
            self.notifications.append(reply.get("method"))
        raise TimeoutError(f"MCP did not reply to {method}")

    def close(self):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()


PROBE = r"""
// Offline restart smoke observation. No installer/launch/quit handler is replaced.
const qaRestartRoot=path.join(home,'qa-restart',id);
const qaRestartTabState=`(() => ({address:document.querySelector('#address')?.value,
  tabs:[...document.querySelectorAll('#tabs [role=tab]')].map(b=>[b.textContent,b.getAttribute('aria-selected')==='true']),
  tint:document.documentElement.style.getPropertyValue('--tint'),
  updateBadge:document.querySelector('#updateKey')?.classList.contains('has-update')}))()`;
let qaRestartBusy=false,qaRestartSeen;
const qaRestartTimer=setInterval(async()=>{
  if(qaRestartBusy||!win||win.isDestroyed()||!views.size||!fs.existsSync(path.join(p.dir,'window.json')))return;
  qaRestartBusy=true;
  try{
    if(fs.existsSync(path.join(p.dir,'qa-close'))){app.quit();return;}
    const requestFile=path.join(qaRestartRoot,'request.json');
    if(!fs.existsSync(requestFile))return;
    const q=read(requestFile);if(q.pid!==process.pid||q.key===qaRestartSeen)return;
    qaRestartSeen=q.key;
    const shell=code=>win.webContents.executeJavaScript(code);
    let result;
    if(q.op==='snapshot'){
      const dom=await shell(qaRestartTabState), tab=views.get(active)?.webContents;
      const ipc=await shell(`window.desk.action('state').then(s=>({id:s.id,version:s.version,theme:s.theme.id,ready:s.ready,checkError:s.checkError,tabs:s.tabs.map(t=>t.url)}))`);
      result={pid:process.pid,image:process.execPath,argv:process.argv,qa,hidden,visible:win.isVisible(),dom,ipc,
        hwnd:win.getNativeWindowHandle().readBigUInt64LE().toString(),focused:win.isFocused(),
        localPage:win.webContents.getURL(),site:tab?await tab.executeJavaScript(`({url:location.href,title:document.title,marker:document.querySelector('main')?.textContent})`):null};
    }else if(q.op==='navigate'){
      const data=JSON.stringify(q.url);
      if(q.newTab){await shell(`document.querySelector('#plus').click()`);
        for(let i=0;i<30;i++){if((await shell(qaRestartTabState)).tabs.length>=q.count)break;await new Promise(r=>setTimeout(r,50));}}
      await shell(`document.querySelector('#address').value=${data};document.querySelector('#go').click()`);
      result=true;
    }else if(q.op==='openUpdate'){
      result=await shell(`(()=>{const b=document.querySelector('#updateKey');if(b.getAttribute('aria-expanded')!=='true')b.click();return true;})()`);
    }else if(q.op==='checkUpdate'){
      result=await panel.webContents.executeJavaScript(`(()=>{const b=[...document.querySelectorAll('#body button')].find(b=>b.textContent.trim()==='检查更新');
        if(!b)throw Error('Update check button not found');b.click();return true;})()`);
    }else if(q.op==='restartButton'){
      const code=`(()=>{const b=[...document.querySelectorAll('#body button')].find(b=>b.textContent.trim()===${JSON.stringify(q.label)});
        return {href:location.href,text:b?.textContent?.trim(),enabled:!!b&&!b.disabled,drawer:!document.querySelector('#drawer').hidden,
          body:document.querySelector('#body').textContent,status:document.querySelector('#message')?.textContent};})()`;
      result=await panel.webContents.executeJavaScript(code);
      if(q.click){
        if(!result.enabled||!result.drawer)throw Error('Restart button is not actionable');
        save(path.join(qaRestartRoot,'click.json'),{...result,pid:process.pid,nativeVisible:win.isVisible(),qa});
        await panel.webContents.executeJavaScript(`(()=>{const b=[...document.querySelectorAll('#body button')].find(b=>b.textContent.trim()===${JSON.stringify(q.label)});
          if(!b||b.disabled)throw Error('Restart button disappeared'); b.click();})()`);
      }
    }else if(q.op==='preferences'){
      await shell(`(()=>{const b=document.querySelector('[data-op=preferences]');if(b.getAttribute('aria-expanded')!=='true')b.click();})()`);
      const inspect=`(() => ({text:document.querySelector('#body textarea')?.value,
        body:document.querySelector('#body').textContent,checks:document.querySelectorAll('#body input[type=checkbox]').length,
        links:[...document.querySelectorAll('#body a')].map(a=>a.href),
        buttons:[...document.querySelectorAll('#body button')].map(b=>b.textContent.trim()),
        drawer:!document.querySelector('#drawer').hidden}))()`;
      for(let i=0;i<60;i++){
        result=await panel.webContents.executeJavaScript(inspect);
        if(result.text!==undefined&&result.drawer)break;
        await new Promise(r=>setTimeout(r,50));
      }
      if(q.text){
        await panel.webContents.executeJavaScript(`(()=>{const field=document.querySelector('#body textarea');
          field.value=${JSON.stringify(q.text)};field.dispatchEvent(new Event('input',{bubbles:true}));
          const b=[...document.querySelectorAll('#body button')].find(b=>b.textContent.includes('保存'));
          if(!b||b.disabled)throw Error('Preference save button is not actionable');b.click();})()`);
      }
    }else throw Error('Unknown smoke request');
    save(path.join(qaRestartRoot,q.key+'.json'),{result});
  }catch(error){if(qaRestartSeen)save(path.join(qaRestartRoot,qaRestartSeen+'.json'),{error:String(error)});}
  finally{qaRestartBusy=false;}
},100);
app.once('will-quit',()=>clearInterval(qaRestartTimer));
"""


def instrument(version_dir, base, fail_target_boot=False, *, visible=False):
    """Apply only to the disposable copies while no renderer uses them."""
    files = ["browser/desktop/main.mjs", "browser/desktop/host.mjs",
             "extension/background.js", "extension/content.js", "extension/active-plan-tab.js", "browser/updates.mjs"]
    result = {}
    for relative in files:
        file = version_dir / relative
        original = file.read_text(encoding="utf-8")
        source = original.replace("https://plan.fpgabbs.cn", base)
        if relative.endswith("main.mjs"):
            source = source.replace("https://www.google.com/", "about:blank")
            if visible:
                site = "new BrowserWindow({width:1380,"
                require(source.count(site) == 1, "Cannot locate offscreen placement seam")
                # Preserve shipping show/hide and activation logic, but leave the
                # user's onscreen apps, taskbar and foreground window undisturbed.
                source = source.replace(site, "new BrowserWindow({x:-30000,y:-30000,focusable:false,skipTaskbar:true,width:1380,")
            anchor = "boot().catch("
            require(source.count(anchor) == 1, "Cannot locate renderer probe insertion point")
            source = source.replace(anchor, f"""
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
app.commandLine.appendSwitch('no-proxy-server');
const qaOriginalFetch=globalThis.fetch;
globalThis.fetch=(input,options)=>{{
  const u=new URL(typeof input==='string'?input:input.url||input.href), fixture={json.dumps(base)};
  if(u.protocol==='http:'&&u.hostname==='127.0.0.1')return qaOriginalFetch(input,options);
  const route='/unexpected/'+u.host+u.pathname;
  // Capture method and URL only, never real credentials or request bodies.
  return qaOriginalFetch(fixture+route,{{method:options?.method||'GET',signal:options?.signal,headers:{{'X-QA-Version':settings.version}}}});
}};
{PROBE}
{anchor}""")
            if fail_target_boot:
                guard = "async function boot(){"
                require(source.count(guard) == 1, "Cannot locate target boot failure injection point")
                source = source.replace(guard, guard + "\n  throw Error('OFFLINE_QA_TARGET_BOOT_FAILED');")
        if relative.endswith("updates.mjs"):
            transport = f"""
const offlineFetch=async(url,options)=>{{
  const u=new URL(url);const origin={json.dumps(base)};
  let route;
  if(u.hostname==='api.github.com')route='/updates/'+(u.search?'scan':'latest');
  else if(u.hostname==='raw.githubusercontent.com' && u.pathname.endsWith('/browser/distribution/release.json'))route='/updates/manifest';
  else if(u.hostname==='github.com')route='/installer';
  else if(u.hostname==='raw.githubusercontent.com' && u.pathname.endsWith('/browser/distribution/windows-update.exe'))route='/component';
  else throw Error('Offline smoke rejected update destination: '+u.hostname);
  const {{get}}=await import('node:http');
  const response=await new Promise((ok,fail)=>get(origin+route,{{signal:options?.signal,headers:{{'X-QA-Source-URL':url,'X-QA-Version':settings.version}}}},ok).on('error',fail));
  if(route.startsWith('/updates/')){{
    const chunks=[];for await(const chunk of response)chunks.push(chunk);
    return {{ok:response.statusCode===200,status:response.statusCode,json:()=>JSON.parse(Buffer.concat(chunks).toString('utf8'))}};
  }}
  return {{ok:response.statusCode===200,status:response.statusCode,body:Readable.toWeb(response)}};
}};
"""
            require(source.count("fetcher=fetch") == 2, "Cannot locate both updater transport hooks")
            source = source.replace("fetcher=fetch", "fetcher=offlineFetch")
            source += transport
        if source != original:
            result[relative] = digest(file)
            file.write_text(source, encoding="utf-8", newline="\n")
    return result


class Fixture:
    def __init__(self, current, target, repo, full, full_hash, component, manifest_only):
        self.target = target
        self.available = False
        self.requests = []
        tag = "browser-v" + target
        name = f"MDY-Plan-Browser-{target}-win-x64.exe"
        body = "Offline Windows restart fixture"
        if component:
            comp_name = (f"MDY-Components-{target}-electron-{current['electronVersion']}"
                         f"-node-{current['nodeSha256'][:12]}-win-x64.exe")
            body += f"\n<!-- mdy-update {comp_name} {digest(component)} {component.stat().st_size} -->"
        release = {"tag_name": tag, "body": body, "assets": [{"name": name,
            "size": full.stat().st_size, "digest": "sha256:" + full_hash,
            "browser_download_url": f"https://github.com/{repo}/releases/download/{tag}/{name}"}]}
        self.release = release
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def unexpected(self):
                fixture.requests.append({"method": self.command, "path": self.path,
                                         "version": self.headers.get('X-QA-Version')})
                self.answer(503, '{}', 'application/json')

            do_PATCH = do_POST = do_PUT = do_DELETE = unexpected

            def do_GET(self):
                if self.path.startswith('/unexpected/'):
                    return self.unexpected()
                fixture.requests.append({"method": self.command, "path": self.path,
                                         "url": self.headers.get('X-QA-Source-URL'),
                                         "version": self.headers.get('X-QA-Version')})
                if self.path in ("/installer", "/component"):
                    file = full if self.path == "/installer" else component
                    if file and fixture.available:
                        self.send_response(200)
                        self.send_header("Content-Length", str(file.stat().st_size))
                        self.end_headers()
                        try:
                            with file.open("rb") as stream:
                                shutil.copyfileobj(stream, self.wfile)
                        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                            pass  # Cleanup may stop an in-flight download.
                        return
                if self.path.startswith("/updates/"):
                    if manifest_only and self.path != "/updates/manifest":
                        self.answer(503, '{}', 'application/json')
                        return
                    row = {**release, "tag_name": tag if fixture.available else "browser-v" + current["version"]}
                    if not fixture.available:
                        old_name = f"MDY-Plan-Browser-{current['version']}-win-x64.exe"
                        row = {**row, "body": "", "assets": [{"name": old_name,
                               "size": 1, "digest": "sha256:" + "0" * 64,
                               "browser_download_url": f"https://github.com/{repo}/releases/download/{row['tag_name']}/{old_name}"}]}
                    answer = [row] if self.path.endswith("/scan") else row
                    self.answer(200, json.dumps(answer), "application/json")
                elif self.path == "/api/session":
                    self.answer(401, '{}', "application/json")
                elif self.path == "/workspace.html" or re.fullmatch(r"/qa-tab-[0-9]+", self.path):
                    name = "Offline workspace" if self.path == "/workspace.html" else self.path[1:]
                    self.answer(200, f"<!doctype html><title>{name}</title><main>offline:{name}</main>", "text/html")
                else:
                    self.answer(404, "offline fixture: not found", "text/plain")

            def answer(self, code, body, content_type):
                data = body.encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", content_type + "; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def unexpected(self, version=None):
        return [req for req in self.requests if req["path"].startswith('/unexpected/') and
                (version is None or req["version"] == version)]

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()


def isolated_environment(directory, home, visible):
    profile = directory / "windows-user"
    desktop = profile / "Desktop"
    roaming = profile / "AppData/Roaming"
    local = profile / "AppData/Local"
    programs = roaming / "Microsoft/Windows/Start Menu/Programs"
    temp = profile / "Temp"
    codex = profile / "qa-codex"
    for path in (desktop, programs, local, temp, codex):
        path.mkdir(parents=True)
    allowed = {"systemroot", "windir", "systemdrive", "comspec", "pathext", "os", "processor_architecture",
               "number_of_processors", "programfiles", "programfiles(x86)", "programw6432", "programdata"}
    env = {k: v for k, v in os.environ.items() if k.lower() in allowed}
    env.update(USERPROFILE=str(profile), APPDATA=str(roaming), LOCALAPPDATA=str(local),
               HOME=str(profile), HOMEDRIVE=profile.drive, HOMEPATH=str(profile)[len(profile.drive):],
               TEMP=str(temp), TMP=str(temp), CODEX_HOME=str(codex), MDY_BROWSER_HOME=str(home),
               PATH=str(SYSTEM))
    if not visible:
        env["MDY_QA_HIDDEN"] = "1"
    powershell = SYSTEM / "WindowsPowerShell/v1.0/powershell.exe"
    probe = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
             "if ([IntPtr]::Size -ne 8) { exit 9 };"
             "'DesktopDirectory','Programs','LocalApplicationData','ApplicationData' | "
             "ForEach-Object { [Environment]::GetFolderPath($_) }; $env:USERPROFILE")
    actual = subprocess.run([powershell, "-NoProfile", "-NonInteractive", "-Command", probe], env=env,
                            cwd=directory, capture_output=True, encoding="utf-8",
                            creationflags=subprocess.CREATE_NO_WINDOW, timeout=15, check=True)
    known = dict(zip(("DesktopDirectory", "Programs", "LocalApplicationData", "ApplicationData", "USERPROFILE environment"),
                     actual.stdout.splitlines()))
    require(list(map(Path, known.values())) == [desktop, programs, local, roaming, profile],
            f"Windows Known Folder isolation refused: {known}")
    return env, known


def relay(profile, method="initialize", params=None):
    cfg = read(profile / "connection.json")
    require(re.fullmatch(r"http://127\.0\.0\.1:\d+", cfg["url"]), "Unexpected MCP relay address")
    data = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}).encode()
    request = Request(cfg["url"] + "/mcp", data, {"Content-Type": "application/json",
                      "Authorization": "Bearer " + cfg["clientToken"]})
    with urlopen(request, timeout=4) as stream:
        return json.load(stream)["result"]


def seed_shortcuts(known, env, directory):
    powershell = SYSTEM / "WindowsPowerShell/v1.0/powershell.exe"
    code = ("$ErrorActionPreference='Stop'; $w=New-Object -ComObject WScript.Shell;"
            "foreach($k in 'DesktopDirectory','Programs'){"
            " $p=[Environment]::GetFolderPath($k);"
            " $name = 'MDY '+[char]0x8ba1+[char]0x5212+[char]0x7ad9+'.lnk';"
            " $l=$w.CreateShortcut((Join-Path $p $name));"
            " $l.TargetPath=Join-Path $env:MDY_BROWSER_HOME 'MDYPlan.exe';"
            " $l.WorkingDirectory=$env:MDY_BROWSER_HOME; $l.Save() }")
    subprocess.run([powershell, "-NoProfile", "-NonInteractive", "-Command", code], cwd=directory, env=env,
                   creationflags=subprocess.CREATE_NO_WINDOW, timeout=20, check=True)
    paths = [x for k in ("DesktopDirectory", "Programs") for x in Path(known[k]).glob('*.lnk')]
    require(len(paths) == 2 and all(p.is_relative_to(directory) for p in paths), "Isolated shortcuts not created")
    return {str(p): digest(p) for p in paths}


def shell_link_fixture(known, env, directory, baseline, target, verify=False):
    powershell = SYSTEM / "WindowsPowerShell/v1.0/powershell.exe"
    pinned = Path(known["ApplicationData"]) / "Microsoft/Internet Explorer/Quick Launch/User Pinned"
    require(pinned.is_relative_to(directory), "Shell links must stay in the disposable roaming profile")
    if not verify:
        for folder in ("TaskBar", "ImplicitAppShortcuts/3140d020380da1d", "ImplicitAppShortcuts/not-a-shell-id"):
            (pinned / folder).mkdir(parents=True)
    paths = {
        "implicit": "ImplicitAppShortcuts/3140d020380da1d/MDY.lnk",
        "taskbar": "TaskBar/MDY.lnk",
        "custom": "TaskBar/MDY custom.lnk",
        "unrelated": "TaskBar/Other.lnk",
        "customIndex": "TaskBar/MDY custom index.lnk",
        "unmanagedDir": "ImplicitAppShortcuts/not-a-shell-id/MDY.lnk",
    }
    links = {name: pinned / rel for name, rel in paths.items()}
    links.update(desktopCustom=Path(known["DesktopDirectory"]) / "MDY 计划站.lnk",
                 startMenu=Path(known["Programs"]) / "MDY 计划站.lnk")
    root = Path(env["MDY_BROWSER_HOME"])
    launcher = root / "MDYPlan.exe"
    old_icon = root / "versions" / baseline / "browser/desktop/plan.ico"
    new_icon = root / "versions" / target / "browser/desktop/plan.ico"
    code = ["$ErrorActionPreference='Stop'; $w=New-Object -ComObject WScript.Shell"]
    ps = lambda value: "'" + str(value).replace("'", "''") + "'"
    for name, file in links.items():
        exe = root / "CodexBridge.exe" if name == "unrelated" else launcher
        ico = root / "CodexBridge.exe" if name in ("custom", "desktopCustom") else new_icon if verify and name in ("implicit", "taskbar", "startMenu") else old_icon
        icon = f"{ico},{1 if name == 'customIndex' else 0}"
        code.append(f"$l=$w.CreateShortcut({ps(file)})")
        if not verify:
            code.append(f"$l.TargetPath={ps(exe)}; $l.IconLocation={ps(icon)}; $l.WorkingDirectory={ps(root)}; "
                        "$l.Arguments='--fixture'; $l.Description='Stay intact'; $l.WindowStyle=7; $l.Hotkey='CTRL+ALT+M'; $l.Save()")
        else:
            code.append(f"if(($l.TargetPath -ine {ps(exe)}) -or (($l.IconLocation -ireplace ',\\s*', ',') -ine {ps(icon)}) "
                        f"-or ($l.WorkingDirectory -ine {ps(root)}) -or ($l.Arguments -cne '--fixture') "
                        f"-or ($l.Description -cne 'Stay intact') -or ($l.WindowStyle -ne 7) "
                        f"-or ($l.Hotkey -inotmatch '^(Alt\\+Ctrl|Ctrl\\+Alt)\\+M$')){{throw 'Unexpected {name} shortcut metadata'}}")
    result = subprocess.run([powershell, "-NoProfile", "-NonInteractive", "-Command", ";\n".join(code)], env=env,
                            cwd=directory, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
    if verify and result.returncode != 0:
        return None  # Native helper may still be working or retrying; caller polls.
    require(result.returncode == 0, f"Shell link fixture failed: {result.stderr.decode(errors='replace')}")
    require({p.relative_to(pinned).as_posix() for p in pinned.rglob('*') if p.is_file()} == set(paths.values()),
            "Unexpected file added/removed in shell shortcut store")
    return {name: digest(file) for name, file in links.items()}


def observe_window(snapshot, expected_visible):
    require(snapshot["visible"] == expected_visible, "Unexpected Electron window visibility")
    user = ctypes.WinDLL("user32", use_last_error=True)
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
    user.MonitorFromWindow.restype = wintypes.HANDLE
    hwnd, pid, rect = int(snapshot["hwnd"]), wintypes.DWORD(), wintypes.RECT()
    user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    require(pid.value == snapshot["pid"] and user.GetWindowRect(hwnd, ctypes.byref(rect)), "Missing native window")
    actual = bool(user.IsWindowVisible(hwnd))
    offscreen = not bool(user.MonitorFromWindow(hwnd, 0))
    require(actual == expected_visible, "Unexpected Win32 window visibility")
    if expected_visible:
        require(offscreen and not snapshot["focused"], "Test surface must stay offscreen and unfocused")
    return {"pid": pid.value, "visible": actual, "offscreen": offscreen,
            "rect": [rect.left, rect.top, rect.right, rect.bottom]}


def close_installer_dialog(exe):
    """Dismiss only the real diagnostic from the exact downloaded test EXE."""
    user = ctypes.WinDLL("user32", use_last_error=True)
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user.EnumWindows.argtypes = [callback, wintypes.LPARAM]
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    matched = []

    @callback
    def visit(hwnd, _):
        cls = ctypes.create_unicode_buffer(100)
        user.GetClassNameW(hwnd, cls, len(cls))
        if cls.value != "#32770":
            return True
        pid = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        try:
            p = ProcessHandle(pid.value)
        except OSError:
            return True
        try:
            if p.image() == exe:
                matched.append(pid.value)
                user.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
        except OSError:
            pass
        finally:
            p.close()
        return True

    user.EnumWindows(visit, 0)
    return matched


def lock_file(file, share=0):
    api = ctypes.WinDLL("kernel32", use_last_error=True)
    api.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
                                wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    api.CreateFileW.restype = wintypes.HANDLE
    api.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = api.CreateFileW(str(file), 0x80000000, share, None, 3, 0x80, None)
    require(handle != ctypes.c_void_p(-1).value, f"Could not lock test file ({ctypes.get_last_error()})")
    return lambda: api.CloseHandle(handle)


def app_request(home, account, pid, op, *, wait=True, **params):
    key = uuid.uuid4().hex
    folder = home / "qa-restart" / account
    write(folder / "request.json", {"key": key, "pid": pid, "op": op, **params})
    if not wait:
        return
    def response():
        value = read(folder / (key + ".json"))
        require("error" not in value, f"Renderer {op}: {value.get('error')}")
        return value
    return until(f"No renderer response ({op}, PID {pid})", response, 35)["result"]


def mcp_preference(mcp, args=None):
    result = mcp.call("tools/call", {"name": "mdy_preferences", "arguments": args or {"action": "read"}})
    require(not result.get("isError"), f"MCP preferences failed: {result['content']}")
    return json.loads(result["content"][0]["text"])


def smoke(args, directory, report):
    home = directory / "mdy-browser-qa-restart"
    home.mkdir()
    receipt = directory / "receipt.json"
    report.update(directory=str(directory), home=str(home), mode=args.mode, failure=args.failure,
                  status="running", stages=[], visibility="native-offscreen" if args.visible else "qa-hidden")

    def checkpoint(stage, **fields):
        report.update(fields)
        report["stages"].append({"name": stage, "at": time.time()})
        write(receipt, report)
        print(stage, flush=True)

    def run(exe, *argv):
        return subprocess.run([exe, *argv], env=env, cwd=directory, capture_output=True,
                              encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW,
                              timeout=120, check=True)

    def start(exe, *argv):
        return subprocess.Popen([exe, *argv], env=env, cwd=directory, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)

    def pointer(key):
        return (home / key).read_text(encoding="utf-8").strip()

    def current_pid(account):
        return read(home / "profiles" / account / "window.json")["pid"]

    def expected_process(account, version, old_pid=None):
        pid = current_pid(account)
        if pid == old_pid:
            return None
        try:
            process = ProcessHandle(pid)
        except OSError:
            return None
        if process.exited() or process.image() != home / "versions" / version / "engine/MDYWorkspace.exe":
            process.close()
            return None
        handles.append(process)
        return process

    old, full = args.previous_installer.resolve(strict=True), args.installer.resolve(strict=True)
    component = args.component.resolve(strict=True) if args.component else None
    versions = home / "versions"
    old_hash, full_hash = digest(old), digest(full)
    for value, expected in ((old_hash, args.expected_previous_sha256), (full_hash, args.expected_sha256),
                            (digest(component) if component else None, args.expected_component_sha256)):
        require(not expected or value == expected.lower(), f"Installer SHA-256 mismatch (got {value})")
    require(old_hash != full_hash, "Select two distinct real installers")
    env, known = isolated_environment(directory, home, args.visible)
    checkpoint("Known Folder preflight passed", knownFolders=known,
               installerPaths={"old": str(old), "new": str(full), "component": str(component) if component else None},
               installerSHA256={"old": old_hash, "new": full_hash, "component": digest(component) if component else None})

    run(old, "--prepare-only")
    prepared = [p for p in versions.iterdir() if (p / "ready").is_file()]
    require(len(prepared) == 1 and not (home / "current").exists(), "Baseline extraction did not leave an unactivated install")
    old_dir = prepared[0]
    baseline = old_dir.name
    named_version = re.fullmatch(r"MDY-Plan-Browser-(\d+\.\d+\.\d+)-win-x64\.exe", full.name)
    require(args.version_override or named_version, "Provide --version-override for a nonstandard EXE filename")
    target = args.version_override or named_version[1]
    require(re.fullmatch(r"\d{1,5}\.\d{1,5}\.\d{1,5}", target) and
            tuple(map(int, target.split("."))) > tuple(map(int, baseline.split("."))), "Invalid target version")
    settings = read(old_dir / "browser/settings.json")
    require(settings["version"] == baseline, "Baseline executable and payload versions disagree")
    require((old_dir / "ready").read_text().strip() == baseline, "Baseline ready marker disagrees")
    for name in ("MDYPlan.exe", "CodexBridge.exe"):
        shutil.copyfile(old_dir / name, home / name)
    (home / "current").write_text(baseline, encoding="ascii")
    shortcut_hashes = seed_shortcuts(known, env, directory)
    shell_links = shell_link_fixture(known, env, directory, baseline, target) if args.shell_link_migration else None
    fixed_before = {name: digest(home / name) for name in ("MDYPlan.exe", "CodexBridge.exe")}
    pref_path = home / "personal-preferences.json"
    auth_file = home / "preferences" / settings["repository"] / "auth.json"
    auth_before = None
    preference_seed = {"text": PREFERENCE, "share": False, "revision": 7, "repository": settings["repository"], "sync": "仅本机"}
    if args.local_preferences:
        preference_seed.update(share=True, sync="等待同步", key=str(uuid.uuid4()), issue=731)
        fake = base64.b64encode(b"OFFLINE-QA-NOT-A-GITHUB-CREDENTIAL").decode("ascii")
        sealed = subprocess.run([old_dir / "MDYProtect.exe", "seal"], input=fake, env=env, cwd=directory,
                                creationflags=subprocess.CREATE_NO_WINDOW, capture_output=True,
                                encoding="ascii", timeout=15, check=True).stdout
        require(sealed, "Could not set up synthetic QA authorization")
        write(auth_file, {"sealed": sealed})
        auth_before = auth_file.read_bytes()
    write(pref_path, preference_seed)
    pref_before = pref_path.read_bytes()
    write(home / "appearance.json", {"theme": "coral"})
    node, cli = old_dir / "runtime/node.exe", old_dir / "browser/cli.mjs"
    run(node, cli, "setup")
    codex_file = Path(env["CODEX_HOME"]) / "config.toml"
    codex_before = codex_file.read_bytes()
    mcp_config = read(home / "mcp-config.json")
    mcp_command = mcp_config["mcpServers"]["mdy-workspace"]
    require(Path(mcp_command["command"]) == home / "CodexBridge.exe" and
            mcp_command["args"] == ["--mcp", "workspace"], "MCP registered outside isolated install")
    accounts = [json.loads(run(node, cli, "add", f"Offline restart {i+1}").stdout)["id"]
                for i in range(1 if args.mode == "single" else 2)]
    profiles = {a: home / "profiles" / a for a in accounts}
    saved_profiles = {a: read(p / "profile.json") for a, p in profiles.items()}
    write(home / "active-profile.json", {"id": accounts[0]})
    write(home / "workspace-access.json", {"ids": accounts})
    checkpoint("Released baseline install layout prepared", versions={"old": baseline, "new": target},
               accounts=saved_profiles, fixedExecutables=fixed_before)

    handles = []
    old_processes = {}
    mcp = None
    release_shortcut = None
    release_launcher = None
    f = Fixture(settings, target, settings["repository"], full, full_hash, component, args.manifest_only)
    try:
        with f:
            report["instrumentedFiles"] = {baseline: instrument(old_dir, f.base, visible=args.visible)}
            start(home / "MDYPlan.exe").wait(timeout=15)
            for a in accounts[1:]:
                start(old_dir / "engine/MDYWorkspace.exe", a, *([] if args.visible else ["--smoke"]))
            for a in accounts:
                old_processes[a] = until(f"Old browser did not launch for {a}", lambda a=a: expected_process(a, baseline))
            snapshot = lambda a, pid: app_request(home, a, pid, "snapshot")
            old_state = {}
            urls = {}
            native_old = {}
            for i, a in enumerate(accounts):
                pid = old_processes[a].pid
                until(f"Old renderer has not loaded site for {a}",
                      lambda: snapshot(a, pid)["dom"]["address"] == f.base + "/workspace.html#projectTodos")
                urls[a] = f.base + f"/qa-tab-{i+1}"
                app_request(home, a, pid, "navigate", url=urls[a], newTab=True, count=2)
                def tab_ready(a, pid):
                    data = snapshot(a, pid)
                    title = urls[a].rsplit('/', 1)[-1]
                    return data if (data["dom"]["address"] == urls[a] and
                                    data["ipc"]["tabs"] == [f.base + "/workspace.html#projectTodos", urls[a]] and
                                    data["dom"]["tabs"] == [["Offline workspace", False], [title, True]] and
                                    data["site"].get("marker") == "offline:" + title) else None
                old_state[a] = until(f"Old tab has not loaded for {a}", lambda: tab_ready(a, pid))
                require(old_state[a]["ipc"]["id"] == a and old_state[a]["ipc"]["version"] == baseline and
                        old_state[a]["qa"] != args.visible and not old_state[a]["hidden"],
                        "Old window/IPC identity or QA visibility mismatch")
                native_old[a] = observe_window(old_state[a], args.visible)
                require(relay(profiles[a])["serverInfo"]["name"] == "xutu-terminal", "Old renderer relay not ready")
            mcp = StdioMcp([mcp_command["command"], *mcp_command["args"]], env, directory)
            initial_mcp = mcp.call("initialize")["serverInfo"]
            require(initial_mcp == {"name": "mdy-workspace", "version": baseline}, "Old Codex MCP version mismatch")
            checkpoint("Old renderer tabs, IPC, and MCP verified", oldWindows=old_state, oldMcp=initial_mcp,
                       oldNativeWindows=native_old)
            if args.local_preferences:
                old_issues = until("Old queued Issue PATCH not observed (invalid positive control)", f.unexpected)
                require(all(x == {"method": "PATCH", "path": '/unexpected/api.github.com/repos/' + settings['repository'] + '/issues/731',
                                  "version": baseline}
                            for x in old_issues), "Unexpected baseline outbound request")
                queued = until("Old sync did not remain queued after synthetic service rejection",
                               lambda: read(pref_path) if read(pref_path).get("sync") == "待重试" else None)
                require(queued["text"] == PREFERENCE and queued["share"] is True and queued["revision"] == 7,
                        "Baseline no longer has a pending shared preference")
                checkpoint("Synthetic old Issue transport positive control passed", baselineIssueRequests=old_issues)
            f.available = True
            foreground = accounts[0]
            old_pid = old_processes[foreground].pid
            app_request(home, foreground, old_pid, "openUpdate")

            def update_check():
                try:
                    data = app_request(home, foreground, old_pid, "restartButton", label=CLICK_TEXT)
                except TimeoutError:
                    return None
                if data["enabled"] and data["drawer"]:
                    return data
                time.sleep(.8)
                return None

            # The renderer's update card normally checks itself on boot; ask it to
            # check again through its real visible control after releasing the fixture.
            app_request(home, foreground, old_pid, "checkUpdate")
            button = until("Actual restart button did not appear", update_check, 150)
            new_dir = versions / target
            require((new_dir / "ready").read_text().strip() == target and pointer("current") == baseline,
                    "New version not staged, or already activated before the click")
            report["instrumentedFiles"][target] = instrument(new_dir, f.base, args.failure == "target-boot",
                                                               visible=args.visible)
            indexes = list((home / "downloads").glob("prepared-*.json"))
            require(len(indexes) == 1, "Update should have one verified installer")
            cached = Path(read(indexes[0])["file"])
            require(cached.parent == home / "downloads" and cached.suffix == ".exe", "Unexpected prepared installer path")
            selected_hash = digest(cached)
            require(selected_hash == (digest(component) if component else full_hash), "Wrong EXE staged for update")
            if component:
                expected_url = (f"https://raw.githubusercontent.com/{settings['repository']}/browser-v{target}"
                                "/browser/distribution/windows-update.exe")
                require(any(r.get("url") == expected_url for r in f.requests), "No download from stable component URL")
                require(not any(r["path"] == "/installer" for r in f.requests), "Full installer fallback is not permitted")
            checkpoint("Real panel shows actionable restart button", panel=button,
                       stagedInstaller={"path": str(cached), "sha256": selected_hash})
            if args.failure == "missing-download":
                cached.rename(cached.with_suffix(".removed-fixture"))
            elif args.failure == "locked-shortcut":
                link = next(Path(x) for x in shortcut_hashes if Path(x).parent == Path(known["DesktopDirectory"]))
                release_shortcut = lock_file(link)
                report["faultInjection"] = {"exclusiveShortcutLock": str(link)}
            elif args.failure == "locked-launcher":
                release_launcher = lock_file(home / "MDYPlan.exe", share=1)  # Readers allowed, replacement blocked.
                report["faultInjection"] = {"launcherShareReadOnly": True}
            app_request(home, foreground, old_pid, "restartButton", wait=False, label=CLICK_TEXT, click=True)
            click_file = home / "qa-restart" / foreground / "click.json"
            click = until("Renderer did not invoke restart button", lambda: read(click_file), 12)
            require(click["text"] == CLICK_TEXT and click["href"].endswith("rail.html?panel=1") and
                    click["qa"] != args.visible and click["nativeVisible"] == args.visible, "Incorrect triggering renderer")
            checkpoint("Restart button clicked in real sidebar renderer", click=click)
            if args.failure == "missing-download":
                def shown_failure():
                    data = app_request(home, foreground, old_pid, "restartButton", label=CLICK_TEXT)
                    return data if data["status"] else None
                warning = until("Rejected restart did not report a renderer error", shown_failure)
                require(pointer("current") == baseline and not (home / "previous").exists() and
                        all(not p.exited() for p in old_processes.values()), "Invalid installer closed a window or activated a version")
                require(mcp.call("initialize")["serverInfo"] == initial_mcp, "Existing MCP changed after rejected restart")
                checkpoint("Missing update installer was rejected without closing the old app", failureWarning=warning,
                           status="passed")
                return
            until("Old browser processes did not exit after restart click",
                  lambda: all(p.exited() for p in old_processes.values()), 35)
            exit_codes = {p.pid: p.exit_code() for p in old_processes.values()}
            require(not any(exit_codes.values()), "An old browser process failed during shutdown")
            checkpoint("All old browser processes exited", exitedPids=list(exit_codes), oldExitCodes=exit_codes)
            if args.failure == "target-boot":
                diagnostic = until("Native updater did not report the target browser failure",
                                   lambda: (home / "restart-error.txt").read_text(encoding="utf-8-sig"), 90)
                require("OFFLINE_QA_TARGET_BOOT_FAILED" in diagnostic, "Native updater reported an unrelated failure")
                require(pointer("current") == baseline and not (home / "previous").exists(),
                        "Native updater did not restore original pointers")
                require((home / "restart-accounts.json").is_file() and
                        all((p / "restart-tabs.json").is_file() for p in profiles.values()),
                        "Failed restart discarded session restore data")
                require(read(profiles[foreground] / "last-error.json")["error"] == "OFFLINE_QA_TARGET_BOOT_FAILED",
                        "Target browser did not report the injected boot failure")
                require(mcp.call("initialize")["serverInfo"] == initial_mcp, "MCP did not return to original version")
                dismissed = until("Native installer diagnostic dialog did not appear",
                                  lambda: close_installer_dialog(cached), 10)
                checkpoint("Target boot failure was reported and rolled back by the native updater", status="passed",
                           restartDiagnostic=diagnostic, dismissedInstallerPids=dismissed)
                return
            until("Normal updater did not activate the target", lambda: pointer("current") == target, 50)
            require(pointer("previous") == baseline, "Normal updater did not retain previous pointer")
            if release_launcher:
                until("New browser did not start while stable launcher was locked",
                      lambda: expected_process(foreground, target, old_pid), args.restart_timeout)
                require(digest(home / "MDYPlan.exe") == fixed_before["MDYPlan.exe"],
                        "Stable launcher changed before releasing the lock")
                require(start(new_dir / "MDYPlan.exe", "--refresh-launcher").wait(timeout=20) == 1,
                        "Versioned helper did not report a transient replacement failure")
                release_launcher()
                release_launcher = None
                until("Running browser did not retry the launcher repair", lambda:
                      digest(home / "MDYPlan.exe") == digest(new_dir / "MDYPlan.exe"), 12)
                checkpoint("Browser started with old locked launcher, then repaired it without another restart")
            if args.expect_shortcut_block:
                dismissed = until("Expected native installer dialog did not appear",
                                  lambda: close_installer_dialog(cached), 15)
                for a in accounts:
                    require(not (profiles[a] / "window.json").exists() and (profiles[a] / "restart-tabs.json").exists(),
                            "Old installer appeared to relaunch despite the locked shortcut")
                require((home / "restart-accounts.json").is_file(), "Old installer consumed window restore data")
                checkpoint("Injected shortcut lock reproduced old exit, pointer shift and no relaunch",
                           status="passed", dismissedInstallerPids=dismissed, reproduced=True)
                return
            if release_shortcut:
                # Keep the fault in place until the real new process has started.
                until("New browser did not launch with an exclusively locked shortcut",
                      lambda: expected_process(foreground, target, old_pid), args.restart_timeout)
                release_shortcut()
                release_shortcut = None
            shortcuts = {str(p): digest(p) for k in ("DesktopDirectory", "Programs") for p in Path(known[k]).glob('*.lnk')}
            require(shortcuts.keys() == shortcut_hashes.keys(), "Normal updater lost/duplicated isolated shortcuts")
            if args.failure == "locked-shortcut":
                require(shortcut_hashes == shortcuts, "Candidate rewrote an existing shortcut")
            checkpoint("Normal updater activated new version", shortcuts={"before": shortcut_hashes, "after": shortcuts,
                                                                           "unchanged": shortcut_hashes == shortcuts})
            new_state = {}
            native_new = {}
            failures = []
            for a in accounts:
                try:
                    new = until(f"New {target} browser did not start for profile {a}",
                                lambda a=a: expected_process(a, target, old_processes[a].pid), args.restart_timeout)
                    data = until(f"New tab did not restore for {a}", lambda: tab_ready(a, new.pid))
                    new_state[a] = data
                    require(data["ipc"]["id"] == a and data["ipc"]["version"] == target and data["ipc"]["theme"] == "coral"
                            and data["qa"] != args.visible, "New renderer IPC/QA visibility mismatch")
                    native_new[a] = observe_window(data, args.visible and not old_state[a]["hidden"])
                    require(data["dom"]["tabs"] == old_state[a]["dom"]["tabs"] and data["ipc"]["tabs"] == old_state[a]["ipc"]["tabs"],
                            "New renderer lost tab order or active tab")
                    require(relay(profiles[a])["serverInfo"]["name"] == "xutu-terminal", "New browser relay not ready")
                    if data["hidden"] != old_state[a]["hidden"]:
                        failures.append(f"Profile {a} changed logical foreground/background state")
                except (TimeoutError, RuntimeError, OSError) as error:
                    failures.append(str(error))
            require(not failures, "; ".join(failures))
            if args.local_preferences:
                migr = until("New browser did not disable old shared preference at startup",
                             lambda: read(pref_path) if read(pref_path).get("share") is False else None)
                require(all(migr[k] == preference_seed[k] for k in ("text", "revision", "key", "issue", "repository")) and
                        migr["sync"] == "仅本机", "Queued legacy preference not disabled safely")
            new_mcp = mcp.call("initialize")["serverInfo"]
            require(new_mcp == {"name": "mdy-workspace", "version": target}, "Persistent Codex MCP did not move to new version")
            mcp_prefs = mcp_preference(mcp)
            require(mcp_prefs.get("text") == PREFERENCE, "Existing Codex MCP could not read the old personal preference")
            fresh_mcp = StdioMcp([mcp_command["command"], *mcp_command["args"]], env, directory)
            try:
                require(fresh_mcp.call("initialize")["serverInfo"] == new_mcp, "New Codex MCP connection failed")
                if target in ('0.9.37','0.9.39'):
                    tools = fresh_mcp.call('tools/list')['tools']
                    ops = next(t for t in tools if t['name']=='mdy_records')['inputSchema']['properties']['op']['enum']
                    require({'records.taskCompletion','records.changeCompletion'}.issubset(ops), 'New MCP lacks completion operations')
                if target in ('0.9.38','0.9.39'):
                    tools = {t['name']: t for t in fresh_mcp.call('tools/list')['tools']}
                    require('afterReceipts' in tools['mdy_batch']['inputSchema']['properties']['items']['items']['properties'], 'Updated MCP lacks guarded continuation')
                    result = mcp.call('tools/call', {'name':'mdy_progress','arguments':{'op':'progress.complete','schema':True}})
                    contract = json.loads(result['content'][0]['text'])
                    require(any('updates' in shape['properties'] for shape in contract['oneOf']), 'Persistent MCP did not load batch progress contract')
                if target == '0.9.39':
                    ops = tools['mdy_records']['inputSchema']['properties']['op']['enum']
                    require({'records.engineeringResults','records.associateEngineeringResult','records.completeWithEngineering',
                             'records.taskSchedule','records.projectStageStatus'}.issubset(ops), 'New MCP lacks candidate records operations')
                    require('plan.scopedUpdate' in tools['mdy_plan']['inputSchema']['properties']['op']['enum'], 'Updated MCP lacks scoped plan workflow')
                    result = mcp.call('tools/call', {'name':'mdy_workflow','arguments':{'topic':'engineering'}})
                    guide = json.loads(result['content'][0]['text'])
                    require(any('records.completeWithEngineering' in row for row in guide), 'Persistent MCP could not load engineering guide')
                    checkpoint('Persistent and fresh MCP load candidate tools and engineering guide', verifiedCandidateTools=True)
            finally:
                fresh_mcp.close()
            require(read(home / "mcp-config.json") == mcp_config and codex_file.read_bytes() == codex_before,
                    "Installed MCP registration changed")
            require(read(home / "workspace-access.json") == {"ids": accounts} and
                    {a: read(p / "profile.json") for a, p in profiles.items()} == saved_profiles,
                    "Workspace grants or profile identity changed")
            if not args.local_preferences:
                require(pref_path.read_bytes() == pref_before, "Preference changed")
            require(digest(home / 'CodexBridge.exe')==fixed_before['CodexBridge.exe'], 'Fixed MCP shim overwritten')
            if tuple(map(int,target.split('.'))) >= (0,9,35):
                require(digest(home / 'MDYPlan.exe')==digest(new_dir / 'MDYPlan.exe'), 'Stable launcher icon not refreshed')
            else:
                require(digest(home / 'MDYPlan.exe')==fixed_before['MDYPlan.exe'], 'Fixed launcher overwritten')
            if shell_links:
                repaired = until("Shell link migration did not finish after foreground restart", lambda:
                                 shell_link_fixture(known, env, directory, baseline, target, verify=True), 14)
                require({k for k in shell_links if shell_links[k] != repaired[k]} == {"implicit", "taskbar", "startMenu"},
                        "Migration touched custom/unrelated links or did not repair all owned legacy links")
                checkpoint("Three owned Shell links migrated; custom Desktop link and all exclusions preserved byte-for-byte",
                           shellLinks={"before": shell_links, "after": repaired})
            checkpoint("Post-update verification finished", newWindows=new_state, newNativeWindows=native_new, newMcp=new_mcp,
                       mcpNotifications=mcp.notifications, restartFailures=failures)
            if args.local_preferences:
                pid = new_state[foreground]["pid"]
                card = app_request(home, foreground, pid, "preferences", text=EDITED_PREFERENCE)
                require(card.get("text") == PREFERENCE and card["checks"] == 0 and not card["links"] and
                        card["buttons"] == ["保存个人偏好"] and "个人偏好仅保存在本机，不会上传。" in card["body"],
                        "New Preferences card is not local-only or lost the original text")
                until("New Preferences card did not persist its edit",
                      lambda: read(pref_path)["text"] == EDITED_PREFERENCE and read(pref_path)["revision"] == 8)
                prefs_after_save = read(pref_path)
                require(prefs_after_save["share"] is False and prefs_after_save["sync"] == "仅本机" and
                        auth_file.read_bytes() == auth_before, "Saving locally changed legacy authorization")
                prefs_read = mcp_preference(mcp)
                require(prefs_read == {"text": EDITED_PREFERENCE, "revision": 8, "destination": "仅本机"},
                        "Persistent MCP did not read the newly saved local preference")
                if args.observe_sync_seconds:
                    time.sleep(args.observe_sync_seconds)
                require(not f.unexpected(target), "New app attempted an unexpected outbound request")
                require(any(r["path"] == "/updates/manifest" and r.get("version") == target for r in f.requests),
                        "Updated app no longer checks the stable alternate manifest")
                checkpoint("New renderer saved locally; no Issue requests after upgrade", preferencesCard=card,
                           migratedPreference=migr, afterLocalSave=prefs_after_save, targetIssueRequests=[])
                if args.rollback:
                    old_issues = f.unexpected(baseline)
                    for a, p in profiles.items():
                        (p / "qa-close").touch()
                    until("New account did not close cleanly for rollback",
                          lambda: all(not (p / "window.json").exists() for p in profiles.values()), 25)
                    for a, p in profiles.items():
                        (p / "qa-close").unlink()
                    f.available = False  # Do not prepare the update anew during the rollback verification.
                    # The rollback launcher delegates to a detached GUI. Do not
                    # capture stdio: an inherited pipe could wait for that GUI to exit.
                    require(start(home / "MDYPlan.exe", "--rollback").wait(timeout=20) == 0,
                            "Isolated fixed launcher reported a rollback failure")
                    require(pointer("current") == baseline and pointer("previous") == target,
                            "Isolated rollback did not select released baseline")
                    rolled = until("Original browser did not reopen on rollback", lambda: expected_process(foreground, baseline))
                    rollback_window = observe_window(snapshot(foreground, rolled.pid), args.visible)
                    require(read(pref_path) == prefs_after_save and f.unexpected(baseline) == old_issues,
                            "Rollback restored old sharing permission or modified preferences")
                    rolled_mcp = StdioMcp([mcp_command["command"], *mcp_command["args"]], env, directory)
                    try:
                        require(rolled_mcp.call("initialize")["serverInfo"]["version"] == baseline,
                                "Rollback MCP did not start the original version")
                        rolled_pref = mcp_preference(rolled_mcp)
                        require(rolled_pref.get("text") == EDITED_PREFERENCE and rolled_pref.get("share") is False,
                                "Old MCP did not read sharing-disabled preference")
                    finally:
                        rolled_mcp.close()
                    checkpoint("Isolated rollback retained local text and disabled sharing", rollbackMcp=rolled_pref,
                               rollbackWindow=rollback_window)
            checkpoint("Restart smoke passed", status="passed")
    finally:
        if release_shortcut:
            release_shortcut()
        if release_launcher:
            release_launcher()
        report["fixtureRequests"] = f.requests
        report["pointerFiles"] = {p.name: p.read_text(encoding="utf-8") for p in
                                  (home / "current", home / "previous", home / "restart-accounts.json") if p.is_file()}
        report["profileArtifacts"] = {a: {name: read(p / name) for name in
             ("restart-tabs.json", "window.json", "last-error.json", "exit-background.json") if (p / name).exists()}
             for a, p in profiles.items()}
        for a, p in profiles.items():
            (p / "qa-close").touch()
        if mcp:
            mcp.close()
        for proc in handles:
            proc.close()
        write(receipt, report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("installer", type=Path, help="Real target full Windows EXE")
    parser.add_argument("evidence", type=Path, help="New evidence directory; must not already exist")
    parser.add_argument("--previous-installer", required=True, type=Path, help="Real baseline full Windows EXE")
    parser.add_argument("--component", type=Path, help="Exercise the published compatible component, with full EXE fallback")
    parser.add_argument("--version-override", help="Target assembly version if the supplied full EXE filename is nonstandard")
    parser.add_argument("--expected-previous-sha256")
    parser.add_argument("--expected-sha256")
    parser.add_argument("--expected-component-sha256")
    parser.add_argument("--mode", choices=("single", "multi"), default="single")
    parser.add_argument("--visible", action="store_true", help="Assert real HWND visibility without placing test windows on a display")
    parser.add_argument("--manifest-only", action="store_true", help="Require automatic update when both GitHub release API paths fail")
    parser.add_argument("--local-preferences", action="store_true", help="Require upgrade from an old queued Issue to local-only preferences")
    parser.add_argument("--observe-sync-seconds", type=float, default=0, help="Observe a post-upgrade sync timer interval")
    parser.add_argument("--rollback", action="store_true", help="After local-preference smoke, test the isolated fixed-launcher rollback")
    parser.add_argument("--failure", choices=("none", "missing-download", "target-boot", "locked-shortcut", "locked-launcher"), default="none",
                        help="Inject one fault only inside the disposable installation")
    parser.add_argument("--expect-shortcut-block", action="store_true",
                        help="For legacy reproduction: require the native dialog and no relaunch after activating target")
    parser.add_argument("--restart-timeout", type=float, default=25)
    parser.add_argument("--shell-link-migration", action="store_true", help="Verify migration only against seeded disposable Shell links")
    args = parser.parse_args()
    if args.expect_shortcut_block and args.failure != "locked-shortcut":
        parser.error("--expect-shortcut-block requires --failure locked-shortcut")
    if args.rollback and not args.local_preferences:
        parser.error("--rollback requires --local-preferences")
    require(os.name == "nt" and ctypes.sizeof(ctypes.c_void_p) == 8, "Use 64-bit Windows Python")
    directory = args.evidence.resolve()
    directory.mkdir(parents=True)
    print(f"Evidence: {directory}", flush=True)
    report = {}
    try:
        smoke(args, directory, report)
    except BaseException as error:
        report.update(status="failed", error=str(error))
        write(directory / "receipt.json", report)
        raise


if __name__ == "__main__":
    main()