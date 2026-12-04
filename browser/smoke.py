"""Exercise an installed package using disposable Windows and Codex profiles (no site writes)."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request

root=Path(sys.argv[1]).resolve()
if not root.name.startswith('mdy-browser-qa-'): raise RuntimeError('Use an isolated test installation')
ver=(root/'current').read_text().strip()
app=root/'versions'/ver
node=app/'runtime/node.exe'
env={**os.environ,'MDY_BROWSER_HOME':str(root),'CODEX_HOME':str(root/'test-codex')}
Path(env['CODEX_HOME']).mkdir(exist_ok=True)
def cli(*args):
    cp=subprocess.run([node,app/'browser/cli.mjs',*args],env=env,capture_output=True,encoding='utf-8',timeout=45)
    data=json.loads(cp.stdout)
    if cp.returncode:raise RuntimeError(data)
    return data
def ask(cfg,name,args):
    q={'jsonrpc':'2.0','id':1,'method':'tools/call','params':{'name':name,'arguments':args}}
    req=urllib.request.Request(cfg['url']+'/mcp',data=json.dumps(q).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+cfg['clientToken']})
    with urllib.request.urlopen(req,timeout=5) as response:r=json.load(response)['result']
    if r.get('isError'):raise RuntimeError(r['content'][0]['text'])
    return json.loads(r['content'][0]['text'])
def wait_job(cfg,j):
    for _ in range(60):
        r=ask(cfg,'xutu_result',{'jobId':j})
        if r['status']=='completed':return r['result']
        time.sleep(.3)
    raise RuntimeError('missing receipt')
def stdio(id):
    queries=[{'jsonrpc':'2.0','id':1,'method':'initialize'},{'jsonrpc':'2.0','id':2,'method':'tools/list'},{'jsonrpc':'2.0','id':3,'method':'ping'}]
    cp=subprocess.run([root/'CodexBridge.exe','--mcp',id],input=''.join(json.dumps(q)+'\n' for q in queries),env=env,capture_output=True,encoding='utf-8',timeout=15)
    rows=[json.loads(line) for line in cp.stdout.splitlines()]
    assert len(rows)==3,(cp.returncode,cp.stderr,cp.stdout)
    tools=[t['name'] for t in rows[1]['result']['tools']]
    assert all(t in tools for t in ['mdy_plan','mdy_connection','mdy_graph','mdy_receipt','mdy_login','mdy_workflow','mdy_preferences','mdy_batch','mdy_read_batch','mdy_accounts'])
    assert 'mdy_feedback' not in tools
    return tools
children=[]
try:
    accounts=[cli('add',s+str(time.time_ns())[-7:]) for s in ['测试甲','测试乙']]
    configs=[]
    for a in accounts:
        reg=cli('connect',a['id'])
        assert 'mdy-workspace' in reg['message']
        child=subprocess.Popen([app/'engine/MDYWorkspace.exe',app/'browser/desktop',a['id'],'--smoke'],env=env,stdin=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
        children.append((child,a['id']))
        file=root/'profiles'/a['id']/'connection.json'
        until=time.monotonic()+50
        while time.monotonic()<until:
            if child.poll() is not None:raise RuntimeError('browser runner exited '+str(child.returncode))
            if file.exists():
                cfg=json.loads(file.read_text())
                reply=ask(cfg,'xutu_status',{})
                if 'jobId' in reply:break
            time.sleep(.4)
        else:raise RuntimeError('browser bridge did not connect')
        status=wait_job(cfg,reply['jobId'])
        print('hidden Chromium + relay receipt',status,flush=True)
        assert status.get('extensionVersion')=='5.4.0' and status.get('bridge')=='connected'
        ui=json.loads((root/'profiles'/a['id']/'qa-ui.json').read_text())
        assert ui['width']==52 and ui['address'] and ui['tabs'] and not ui['visible'] and ui['native'] and ui['controls']==['connect','accounts','preferences','copyDom','guide','updates','settings','github'],ui
        print('native rail',ui,flush=True)
        configs.append(cfg)
        print('registered Codex tools',stdio(a['id']),flush=True)
    assert configs[0]['url']!=configs[1]['url'] and configs[0]['clientToken']!=configs[1]['clientToken']
    try:ask({**configs[1],'clientToken':configs[0]['clientToken']},'xutu_status',{})
    except urllib.error.HTTPError as e:assert e.code==401
    else:raise AssertionError('cross profile credential accepted')
    selected=[a['id'] for a in accounts]
    (root/'workspace-access.json').write_text(json.dumps({'ids':selected}),encoding='utf-8')
    queries=[{'name':'mdy_accounts','arguments':{}}]+[{'name':'mdy_connection','arguments':{'accountId':id}} for id in selected+['ffffffffffff']]
    lines=''.join(json.dumps({'jsonrpc':'2.0','id':i,'method':'tools/call','params':q})+'\n' for i,q in enumerate(queries,1))
    cp=subprocess.run([root/'CodexBridge.exe','--mcp','workspace'],input=lines,env=env,capture_output=True,encoding='utf-8',timeout=24,creationflags=subprocess.CREATE_NO_WINDOW)
    results=[json.loads(row)['result'] for row in cp.stdout.splitlines()]
    assert [a['id'] for a in json.loads(results[0]['content'][0]['text'])]==selected
    for cfg,res in zip(configs,results[1:3]):
        ticket=json.loads(res['content'][0]['text'])
        assert wait_job(cfg,ticket['jobId'])['bridge']=='connected'
    assert results[-1]['isError']
    print('single Codex gateway, two actual read receipts, unselected account rejected: pass',flush=True)
    print('github release check:',cli('update'),flush=True)
finally:
    for child,id in children:
        (root/'profiles'/id/'qa-close').touch()
        child.stdin.close()
        try:child.wait(timeout=12)
        except subprocess.TimeoutExpired:child.terminate()
