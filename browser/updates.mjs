import {createHash,randomUUID} from 'node:crypto';
import {createWriteStream,createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {settings} from './common.mjs';
const repo=settings.repository;
export function newer(a,b) {
  const parse=s=>{if(!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(s))throw Error('版本号无效');return s.split('.').map(Number);};
  const x=parse(a),y=parse(b);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];
}
export function choose(releases,current) {
  let best=null;
  for(const release of releases) {
    if(!release||release.draft||release.prerelease||typeof release.tag_name!=='string'||!release.tag_name.startsWith(settings.tagPrefix))continue;
    const version=release.tag_name.slice(settings.tagPrefix.length);
    if(!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)||newer(version,current)<=0||(best&&newer(version,best.version)<=0))continue;
    const names=['MDY-Components-'+version+'-electron-'+settings.electronVersion+'-node-'+settings.nodeSha256.slice(0,12)+'-win-x64.exe',settings.assetPrefix+version+'-win-x64.exe'];
    for(const name of names){
      const asset=release.assets?.find(a=>a.name===name);
      const url='https://github.com/'+repo+'/releases/download/'+release.tag_name+'/'+name;
      if(asset?.browser_download_url!==url||!/^sha256:[a-f0-9]{64}$/.test(asset?.digest||'')||!Number.isSafeInteger(asset.size)||asset.size<=0)continue;
      // The user-facing release has one installer. Compatible browsers read the component from the same source tag.
      const body=release.body||'';
      const note=body.match(/<!-- mdy-update (\S+) ([a-f0-9]{64}) (\d{1,10}) -->/);
      if(name===names[1]&&note?.[1]===names[0]&&Number(note[3])>0){
        best={version,name:names[0],url:'https://raw.githubusercontent.com/'+repo+'/'+release.tag_name+'/browser/distribution/windows-update.exe',digest:note[2],size:Number(note[3]),fullInstaller:{name,url,digest:asset.digest.slice(7),size:asset.size},notes:body.replace(note[0],'').trim().slice(0,3000)};
        break;
      }
      best={version,name,url,digest:asset.digest.slice(7),size:asset.size,notes:(release.body||'').slice(0,3000)};break;
    }
  }
  return best;
}
export async function checkUpdates(current=settings.version,fetcher=fetch) {
  const base='https://api.github.com/repos/'+repo+'/releases';
  const manifest='https://raw.githubusercontent.com/'+repo+'/main/browser/distribution/release.json';
  async function readRelease(url){
    const res=await fetcher(url,{headers:{Accept:'application/vnd.github+json','User-Agent':'MDY-Plan-Browser'},cache:'no-store',signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!res.ok)throw Error('更新检查失败（GitHub '+res.status+'）');
    return res.json();
  }
  async function readManifest(url){
    const row=await readRelease(url);
    if(!choose([row],'0.0.0'))throw Error('更新清单无效');
    return choose([row],current);
  }
  const results=await Promise.allSettled([
    readRelease(base+'/latest').then(row=>choose([row],current)),
    scanPages(),
    readManifest(manifest)
  ]);
  const updates=results.filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value);
  if(updates.length)return updates.reduce((a,b)=>newer(b.version,a.version)>0?b:a);
  const [,scan]=results;
  if(scan.status==='fulfilled')return null;

  // The shared raw/main URL can be stale even with cache:no-store, and /latest
  // may be a non-browser release. Try a fresh cache key once; without a complete
  // scan, no newer candidate is not proof that this installation is current.
  try{
    const found=await readManifest(manifest+'?mdy-refresh='+randomUUID());
    if(found)return found;
  }catch{}
  const status=/^更新检查失败（GitHub (\d{3})）$/.exec(scan.reason?.message)?.[1];
  throw Error('暂时无法确认最新浏览器版本'+(status?'（GitHub HTTP '+status+'）':'')+'，请稍后重试或查看官方发布页。');

  async function scanPages(){
    let best=null;
    for(let page=1;;page++){
      const rows=await readRelease(base+'?per_page=100&page='+page);
      if(!Array.isArray(rows))throw Error('更新源响应无效');
      const found=choose(rows,best?.version||current); if(found)best=found;
      if(rows.length<100)return best;
    }
  }
}
export async function download(release,folder,fetcher=fetch) {
  await fs.mkdir(folder,{recursive:true});
  const file=path.join(folder,randomUUID()+'.exe');
  const response=await fetcher(release.url,{signal:AbortSignal.timeout(900000)});
  if(!response.ok||!response.body)throw Error('更新包下载失败');
  const hash=createHash('sha256'); let bytes=0;
  try{
    await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,enc,cb){
      bytes+=chunk.length;if(bytes>release.size)return cb(Error('更新包长度不符'));
      hash.update(chunk);cb(null,chunk);
    }}),createWriteStream(file,{flags:'wx'}));
    if(bytes!==release.size||hash.digest('hex')!==release.digest)throw Error('更新包校验失败');
    return file;
  }catch(e){await fs.rm(file,{force:true});throw e;}
}

export async function preparedFile(release,folder){
  const index=path.join(folder,'prepared-'+release.digest+'.json');
  try{
    const item=JSON.parse(await fs.readFile(index,'utf8'));
    if(path.dirname(item.file)!==folder||!item.file.endsWith('.exe'))return null;
    if((await fs.stat(item.file)).size!==release.size)return null;
    const hash=createHash('sha256');for await(const block of createReadStream(item.file))hash.update(block);
    return hash.digest('hex')===release.digest?item.file:null;
  }catch{return null;}
}
