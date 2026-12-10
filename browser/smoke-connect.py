"""Disposable Windows EXE regression: real sidebar IPC, session cookies, relay and persistent stdio MCP.

Only loopback website/update transports, offscreen focus and fixed test clicks are instrumented.
No production accounts, files, website mutations or client registrations are used.
"""
import argparse
import importlib.util
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import threading
from urllib.parse import parse_qs, urlsplit
import time

spec = importlib.util.spec_from_file_location('restart', Path(__file__).with_name('smoke-restart.py'))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

PROBE = """
    }else if(q.op==='webLogin'){
      result=await views.get(active).webContents.executeJavaScript(`document.querySelector('#login').click();true`);
    }else if(q.op==='card'){
      if(!['accounts','connect'].includes(q.card))throw Error('Unexpected card');
      result=await shell(`document.querySelector('[data-op="'+${JSON.stringify(q.card)}+'"]').click();true`);
    }else if(q.op==='inspectCard'){
      result=await panel.webContents.executeJavaScript(`({title:document.querySelector('#title').textContent,
        message:document.querySelector('#message').textContent,
        rows:[...document.querySelectorAll('.connection-heading')].map(h=>[h.querySelector('strong').textContent,h.querySelector('.scope-state').textContent]),
        accounts:[...document.querySelectorAll('.account-row .identity')].map(n=>n.textContent),
        button:document.querySelector('.connection-footer .primary')?.textContent,
        ready:document.querySelector('.connection-footer .primary')?.disabled===false})`);
    }else if(q.op==='clickConnect'){
      result=await panel.webContents.executeJavaScript(`document.querySelector('.connection-footer .primary').click();true`);
"""

def exercise(installer, directory, baseline):
    directory.mkdir(parents=True)
    home = directory / 'mdy-browser-qa-connect'
    home.mkdir()
    env, _ = r.isolated_environment(directory, home, True)
    def run(*args):
        return subprocess.run(args, cwd=directory, env=env, capture_output=True, check=True,
                              creationflags=subprocess.CREATE_NO_WINDOW, timeout=90).stdout
    run(installer.resolve(strict=True), '--prepare-only')
    version, = (home / 'versions').iterdir()
    (home / 'current').write_text(version.name, encoding='ascii')
    for name in ('MDYPlan.exe','CodexBridge.exe'):
        shutil.copyfile(version/name,home/name)
    cli = [version/'runtime/node.exe', version/'browser/cli.mjs']
    run(*cli, 'setup')
    ids = [json.loads(run(*cli, 'add', 'QA '+str(i)))['id'] for i in range(4)]
    names = ['qa-one','qa-two','qa-new','qa-unselected']
    engineering={'taskId':'offline-qa-task','projectId':'offline-qa-project','number':'FG-QA-007','version':'V2'}
    r.write(home/'workspace-access.json', {'ids':ids[:2]})
    states = dict(zip(names,names))
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            u=urlsplit(self.path)
            if u.path=='/workspace.html':
                name=parse_qs(u.query)['user'][0]
                r.require(name in names,'Non-fixture login')
                code,body=200,f'''<!doctype html><button id="login" onclick="document.cookie='qa={name}; path=/'">QA login</button>'''
            elif u.path=='/api/session':
                cookie=self.headers.get('Cookie','').removeprefix('qa=');user=states.get(cookie)
                code,body=(200,json.dumps({'username':user,'actor':user,'role':'user'})) if user else (401,'{}')
            elif u.path=='/api/records/tasks' and self.headers.get('Cookie')=='qa=qa-new':
                code,body=200,json.dumps([{'id':engineering['taskId'],'projectId':engineering['projectId'],
                                           'number':'QA-001','type':'FPGA工程','status':'待验收'}])
            elif u.path=='/api/records/tasks/'+engineering['taskId']+'/engineering-results' and self.headers.get('Cookie')=='qa=qa-new':
                r.require(not u.query or parse_qs(u.query)=={'q':[engineering['number']]},'MCP did not send exact project-task option search')
                code,body=200,json.dumps({'kind':'FG','canEdit':True,'linked':[],'occupied':[],
                                          'items':[{'number':engineering['number'],'version':'V2','status':'published','resultName':'QA-only result'}]})
            elif u.path=='/api/records/tasks/'+engineering['taskId']+'/completion' and self.headers.get('Cookie')=='qa=qa-new':
                code,body=200,json.dumps({'enabled':True,'task':{'id':engineering['taskId'],'number':'QA-001','status':'待验收'},
                                          'canSubmit':True,'approver':False,'review':None})
            else:code,body=404,'{}'
            self.send_response(code);self.send_header('Content-Type','text/html' if u.path=='/workspace.html' else 'application/json');self.end_headers();self.wfile.write(body.encode())
        def log_message(self,*args):pass
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    origin=f'http://127.0.0.1:{server.server_port}'
    r.PROBE=r.PROBE.replace("    }else if(q.op==='navigate'){",PROBE+"    }else if(q.op==='navigate'){")
    r.instrument(version,origin,visible=True)
    main=version/'browser/desktop/main.mjs'
    src=main.read_text(encoding='utf-8'); anchor='&&win.isFocused();'
    r.require(src.count(anchor)==1,'Cannot locate offscreen focus seam')
    main.write_text(src.replace(anchor,"&&fs.readFileSync(path.join(home,'qa-focused'),'utf8')===id;"),encoding='utf-8')
    for i,account in enumerate(ids):
        p=home/'profiles'/account
        r.write(p/'restart-tabs.json',{'urls':[origin+'/workspace.html?user='+names[i]],'index':0})
    processes=[];mcp=None
    try:
        def start(i):
            (home/'qa-focused').write_text(ids[i],encoding='ascii')
            process=subprocess.Popen([version/'engine/MDYWorkspace.exe',ids[i]],env=env,cwd=directory,
                                      creationflags=subprocess.CREATE_NO_WINDOW,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            processes.append(process)
            r.until('fixture renderer boot',lambda:r.read(home/'profiles'/ids[i]/'window.json'))
        def action(i,op,**kw):return r.app_request(home,ids[i],processes[i].pid,op,**kw)
        def login(i):
            action(i,'webLogin');action(i,'card',card='accounts')
            r.until('accounts panel did not adopt web session',lambda:names[i] in action(i,'inspectCard')['accounts'])
        def tool(name,args):
            response=mcp.call('tools/call',{'name':name,'arguments':args});r.require(not response.get('isError'),'Unexpected tool error')
            return json.loads(response['content'][0]['text'])
        for i in range(2):
            # Existing authorized accounts must already be bound.
            r.write(home/'profiles'/ids[i]/'verified-account.json',{'username':names[i],'actor':names[i]})
            start(i);login(i)
        mcp=r.StdioMcp([home/'CodexBridge.exe','--mcp','workspace'],env,directory)
        r.require(mcp.call('initialize')['serverInfo']['version']==version.name,'Wrong MCP version')
        initial=tool('mdy_accounts',{});r.require([x['id'] for x in initial]==ids[:2] and all(x['verified'] for x in initial),'Old accounts not connected')
        for i in (2,3):start(i);login(i)
        (home/'qa-focused').write_text(ids[2],encoding='ascii')
        action(2,'card',card='connect');r.until('panel not ready',lambda:action(2,'inspectCard')['ready'])
        def click():
            action(2,'clickConnect')
            return r.until('connection result missing',lambda:(s if (s:=action(2,'inspectCard'))['ready'] and s['message'] else None))
        card=click();listed=tool('mdy_accounts',{});selected=tool('mdy_acting_account',{'accountId':ids[2]})
        if baseline:
            r.require(card['message']=='连接完成' and dict(card['rows'])[names[2]]=='未连接' and [x['id'] for x in listed]==ids[:2] and selected['outcome']=='account_not_authorized','Did not reproduce original false success')
        else:
            r.require(card['message']=='本次工作区已连接 3 个' and dict(card['rows'])[names[2]]=='工作区已连接' and [x['id'] for x in listed]==ids[:3] and all(x['verified'] for x in listed) and selected['accountId']==ids[2] and selected['username']==names[2],'Hot discovery failed')
            states[names[1]]='qa-mismatch'
            partial=click();r.require('未连接 1 个' in partial['message'] and dict(partial['rows'])[names[1]]=='未连接' and partial['button']=='重试未连接账号','False partial success')
            r.require(tool('mdy_acting_account',{'accountId':ids[1]})['outcome']=='identity_unverified','Server mismatch accepted')
            states[names[1]]=names[1];again=click()
            r.require(again['message']=='本次工作区已连接 3 个' and tool('mdy_acting_account',{'accountId':ids[1]})['username']==names[1],'Retry failed')
            r.require(r.read(home/'workspace-access.json')['ids']==ids[:3] and tool('mdy_acting_account',{'accountId':ids[3]})['outcome']=='account_not_authorized','Scope changed unexpectedly')
            if version.name=='0.9.39':
                ticket=tool('mdy_read_batch',{'accountId':ids[2],'items':[
                    {'op':'records.engineeringResults','params':engineering},
                    {'op':'records.taskSchedule','params':{'taskId':engineering['taskId']}}]})
                receipt=None
                for _ in range(40):
                    receipt=tool('mdy_receipt',{'accountId':ids[2],'jobId':ticket['jobId']})
                    if receipt['status']=='completed':break
                    time.sleep(.15)
                r.require(receipt and receipt['status']=='completed' and receipt['id']==ticket['jobId'],'Readback lost original job ID')
                r.write(directory/'engineering-receipt.json',receipt)
                r.require('steps' in receipt['result'], 'Business MCP failed before dispatch: '+json.dumps(receipt['result'],ensure_ascii=False))
                step=receipt['result']['steps'][0]
                r.require(step['serverVerified'] and step['data']['state']=='ready' and
                          step['data']['before']['selection']=={'number':engineering['number'],'version':'V2'},'Engineering option readback failed')
                schedule=receipt['result']['steps'][1]
                r.require(schedule['serverVerified'] and schedule['data']['taskId']==engineering['taskId'], 'Schedule did not read the same offline task')
        print(version.name,'baseline reproduced' if baseline else 'hot discovery, partial failure, retry verified',flush=True)
    finally:
        if mcp:mcp.close()
        for i,proc in enumerate(processes):
            (home/'profiles'/ids[i]/'qa-close').touch()
            try:proc.wait(timeout=10)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
        server.shutdown();server.server_close()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('installer',type=Path);parser.add_argument('evidence',type=Path);parser.add_argument('--baseline',action='store_true');args=parser.parse_args()
    exercise(args.installer,args.evidence.resolve(),args.baseline)