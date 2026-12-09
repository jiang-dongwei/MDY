"""Build the per-user Windows x64 installer, without importing any user profile data."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CONFIG = json.loads((HERE / 'settings.json').read_text(encoding='utf-8'))
OUT = ROOT / 'dist' / 'browser'
COMPILER = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'

def sha256(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()

def compile_program(name, sources, dest, assembly, resource=None, console=False):
    args = [str(COMPILER), '/nologo', '/optimize+', '/utf8output', '/codepage:65001', '/platform:x64',
            '/target:' + ('exe' if console else 'winexe'), '/out:' + str(dest / name),
            '/win32icon:' + str(HERE / 'plan.ico'),
            '/r:System.Security.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll',
            '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll', '/r:Microsoft.CSharp.dll']
    if resource:
        args.append('/resource:' + str(resource) + ',payload')
    subprocess.run(args + [str(assembly), str(HERE / 'Paths.cs')] + [str(HERE / f) for f in sources],check=True)

def build(args):
    OUT.mkdir(parents=True, exist_ok=True)
    version = args.version_override or CONFIG['version']
    rev = CONFIG['electronVersion']
    chrome = args.engine or Path(tempfile.gettempdir()) / ('mdy-electron-v' + rev + '-win32-x64.zip')
    if not chrome.is_file():
        temp = chrome.with_suffix('.download')
        urllib.request.urlretrieve('https://github.com/electron/electron/releases/download/v'+rev+'/electron-v'+rev+'-win32-x64.zip',temp)
        if sha256(temp) != CONFIG['electronSha256']: raise ValueError('Chromium download checksum mismatch')
        os.replace(temp,chrome)
    if sha256(chrome) != CONFIG['electronSha256']: raise ValueError('Chromium checksum mismatch')
    runtime = args.terminal / 'runtime'
    if not (runtime / 'node.exe').is_file() or not (runtime / 'LICENSE').is_file(): raise ValueError('Missing portable Node runtime or license')
    if json.loads((args.terminal / 'package.json').read_text(encoding='utf-8'))['version'] != CONFIG['terminalVersion']: raise ValueError('Portable terminal version mismatch')
    for f in ['package.json','extension/manifest.json']:
        if json.loads((ROOT / f).read_text(encoding='utf-8'))['version'] != CONFIG['terminalVersion']: raise ValueError('Terminal version mismatch')
    with tempfile.TemporaryDirectory(prefix='mdy-browser-build-') as tmp:
        work=Path(tmp)
        assembly=work/'version.cs'
        assembly.write_text('[assembly:System.Reflection.AssemblyVersion("'+version+'.0")]\n[assembly:System.Reflection.AssemblyProduct("MDY 计划站专用浏览器")]',encoding='utf-8-sig')
        with assembly.open('a',encoding='utf-8') as cs:
            cs.write('internal static class RuntimeBase { public const string Engine="'+rev+'"; public const string Node="'+sha256(runtime/'node.exe')+'"; }')
        if sha256(runtime/'node.exe')!=CONFIG['nodeSha256']: raise ValueError('Node runtime checksum mismatch')
        compile_program('MDYPlan.exe',['Launcher.cs'],work,assembly)
        compile_program('CodexBridge.exe',['Launcher.cs'],work,assembly,console=True)
        compile_program('MDYProtect.exe',['Protect.cs'],work,assembly,console=True)
        payload=work/'payload.zip'
        with zipfile.ZipFile(payload,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
            for name in ['MDYPlan.exe','CodexBridge.exe','MDYProtect.exe']: z.write(work/name,name)
            for name in ['node.exe','LICENSE']: z.write(runtime/name,'runtime/'+name)
            for name in ['package.json','LICENSE']: z.write(ROOT/name,name)
            for folder in ['extension','mcp']:
                for f in sorted((ROOT/folder).iterdir()):
                    if folder=='extension' and (f.name in {'manifest.json','local-task-recovery.js','START-HERE.txt','sidebar-loader.js','sidebar-ui.js'} or f.name.startswith('ui')): continue
                    if f.is_file() and f.suffix in ['.mjs','.js','.json','.html','.css','.md','.txt']: z.write(f,folder+'/'+f.name)
            z.writestr('browser/settings.json',json.dumps({**CONFIG,'version':version},indent=2)+'\n')
            for name in ['cli.mjs','client-setup.mjs','common.mjs','bridge.mjs','gateway.mjs','updates.mjs','README.md','Chromium-LICENSE']:
                z.write(HERE/name,'browser/'+name)
            for f in sorted((HERE/'modules').glob('*.mjs')): z.write(f,'browser/modules/'+f.name)
            z.write(HERE/'modules/rules-defaults.json','browser/modules/rules-defaults.json')
            for f in (HERE/'desktop').iterdir():
                if f.is_file(): z.write(f,'browser/desktop/'+f.name)
            for f in sorted((HERE/'desktop/guide').iterdir()):
                if f.suffix=='.png': z.write(f,'browser/desktop/guide/'+f.name)
            z.write(HERE/'plan.ico','browser/desktop/plan.ico')
            z.writestr('engine/resources/app/package.json',json.dumps({'name':'mdy-plan-browser','productName':'MDY 计划站','version':version,'main':'main.cjs'},ensure_ascii=False))
            z.write(HERE/'engine-entry.cjs','engine/resources/app/main.cjs')
            with zipfile.ZipFile(chrome) as chromium:
                for f in chromium.infolist():
                    if f.is_dir() or f.filename=='resources/default_app.asar': continue
                    relative='MDYWorkspace.exe' if f.filename=='electron.exe' else f.filename
                    if '..' in Path(relative).parts: raise ValueError('Invalid engine archive')
                    with chromium.open(f) as src,z.open('engine/'+relative,'w',force_zip64=True) as dst: shutil.copyfileobj(src,dst,1<<20)
        name=CONFIG['assetPrefix']+version+'-win-x64.exe'
        compile_program(name,['Installer.cs'],work,assembly,resource=payload)
        shutil.copy2(work/name,OUT/name)
        (OUT/(name+'.sha256')).write_text(sha256(OUT/name)+'  '+name+'\n',encoding='ascii')
        print(OUT/name)
        # Component releases reuse the installed version's pinned engine and Node.
        with zipfile.ZipFile(payload) as full,zipfile.ZipFile(work/'components.zip','w',compression=zipfile.ZIP_DEFLATED) as small:
            for member in full.namelist():
                if member.startswith('engine/resources/app/') or not member.startswith(('engine/','runtime/')): small.writestr(member,full.read(member))
        small_name='MDY-Components-'+version+'-electron-'+rev+'-node-'+sha256(runtime/'node.exe')[:12]+'-win-x64.exe'
        compile_program(small_name,['Installer.cs'],work,assembly,resource=work/'components.zip')
        shutil.copy2(work/small_name,OUT/small_name)
        (OUT/(small_name+'.sha256')).write_text(sha256(OUT/small_name)+'  '+small_name+'\n',encoding='ascii')
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--terminal',type=Path,default=Path('C:/MDY-Terminal/5.4.0/mdy-terminal-v5.4.0-win-x64'))
    parser.add_argument('--engine',type=Path)
    parser.add_argument('--version-override',help='Build an unreleased version for local upgrade tests')
    args=parser.parse_args()
    if args.version_override:
        import re
        if not re.fullmatch(r'\d{1,5}\.\d{1,5}\.\d{1,5}',args.version_override):parser.error('invalid version override')
    build(args)
