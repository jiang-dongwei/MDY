import fs from 'node:fs';
import path from 'node:path';
import {home,save} from '../common.mjs';
import {object} from './domains.mjs';

export const catalogURL='https://plan.fpgabbs.cn/api/openapi.json';
export const catalogPeriod=5*60_000;
const retryPeriod=30_000,maxBytes=1024*1024,maxRows=1024;
const verbs=['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE','TRACE'];
const safePath=/^\/(?:[A-Za-z0-9_-]+|\{[A-Za-z_][A-Za-z0-9_-]*\})(?:\/(?:[A-Za-z0-9_-]+|\{[A-Za-z_][A-Za-z0-9_-]*\}))*$/;
const safeVersion=/^\d{1,6}(?:\.\d{1,6}){1,3}(?:-[A-Za-z0-9.-]{1,24})?$/;
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const matches=(pattern,value,max)=>typeof value==='string'&&value.length<=max&&pattern.test(value);
const etag=value=>matches(/^(?:W\/)?"[\x21\x23-\x7e]*"$/,value,180)?value:null;
const safeIdentifier=/^[A-Za-z_][A-Za-z0-9_.-]*$/;
const locations=['query','path','header','cookie'];
const types=['integer','number','boolean','string','array','object'];

export const apiCatalogTool={name:'mdy_api_catalog',
  description:'读取官方 OpenAPI 目录（仅文档，不调用接口）。自动刷新，可指定 refresh、method、path 或 query；断网返回最近一次有效目录并标记过时。',
  annotations:{readOnlyHint:true,openWorldHint:true},
  inputSchema:object({refresh:{type:'boolean'},method:{enum:verbs},path:{type:'string',maxLength:180},query:{type:'string',maxLength:80},
    offset:{type:'integer',minimum:0,maximum:maxRows},limit:{type:'integer',minimum:1,maximum:50}})};

function parameters(values){
  if(!Array.isArray(values))return [];
  return values.slice(0,32).filter(p=>isObject(p)&&!Object.hasOwn(p,'$ref')&&matches(safeIdentifier,p.name,64)&&locations.includes(p.in))
    .map(p=>({name:p.name,in:p.in,required:p.in==='path'||p.required===true,type:types.includes(p.schema?.type)?p.schema.type:null}));
}
function project(doc){
  if(!matches(/^3\.(?:0|1|2)\.\d+$/,doc?.openapi,16)||!matches(safeVersion,doc?.info?.version,48)||!isObject(doc.paths))throw Error();
  const entries=[];
  for(const [route,group] of Object.entries(doc.paths)){
    if(!matches(safePath,route,180)||!isObject(group)||Object.hasOwn(group,'$ref'))continue;
    for(const method of verbs){
      const op=group[method.toLowerCase()];
      if(!isObject(op)||Object.hasOwn(op,'$ref'))continue;
      const params=new Map();
      for(const p of [...parameters(group.parameters),...parameters(op.parameters)])params.set(p.in+':'+p.name,p);
      entries.push({method,path:route,deprecated:op.deprecated===true,parameters:[...params.values()].slice(0,32)});
      if(entries.length>maxRows)throw Error();
    }
  }
  if(!entries.length)throw Error();
  entries.sort((a,b)=>a.path.localeCompare(b.path,'en')||a.method.localeCompare(b.method,'en'));
  return {apiVersion:doc.info.version,openapi:doc.openapi,entries};
}

function load(file){
  try{
    if(!file||fs.statSync(file).size>maxBytes)return null;
    const raw=JSON.parse(fs.readFileSync(file,'utf8'));
    if(raw.schema!==1||!Number.isSafeInteger(raw.checked)||!Number.isSafeInteger(raw.fetched)||raw.fetched<0||raw.checked<raw.fetched||raw.checked>Date.now()||
      !Array.isArray(raw.entries)||raw.entries.length>maxRows)return null;
    const paths=Object.create(null);
    for(const e of raw.entries){
      if(!matches(safePath,e?.path,180)||!verbs.includes(e.method))return null;
      paths[e.path]??=Object.create(null);
      paths[e.path][e.method.toLowerCase()]={deprecated:e.deprecated,parameters:e.parameters?.map?.(p=>({name:p.name,in:p.in,required:p.required,schema:{type:p.type}}))};
    }
    return {...project({paths,openapi:raw.openapi,info:{version:raw.apiVersion}}),fetched:raw.fetched,checked:raw.checked,etag:etag(raw.etag)};
  }catch{return null;}
}

async function readBody(response){
  if(!response.body||Number(response.headers.get('content-length'))>maxBytes)throw Error();
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>maxBytes)throw Error();
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  }finally{void reader.cancel().catch(()=>{});}
}

export function createCatalog({request=globalThis.fetch,now=Date.now,file}={}){
  let snapshot=load(file),pending,lastAttempt=null,attemptStatus=null;
  async function fetchCatalog(){
    lastAttempt=now();
    try{
      const headers={Accept:'application/json'};
      if(snapshot?.etag)headers['If-None-Match']=snapshot.etag;
      const response=await request(catalogURL,{method:'GET',credentials:'omit',redirect:'error',cache:'no-store',headers,signal:AbortSignal.timeout(5000)});
      if(response.status===304&&!response.redirected&&snapshot?.etag){snapshot={...snapshot,checked:now()};}
      else{
        if(response.status!==200||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')||response.redirected){
          void response.body?.cancel().catch(()=>{});
          attemptStatus='http_or_format';return;
        }
        const fetched=now();
        try{snapshot={...project(await readBody(response)),checked:now(),fetched,etag:etag(response.headers.get('etag'))};}
        catch{attemptStatus='invalid_document';return;}
      }
      attemptStatus=null;
      if(file){try{save(file,{schema:1,...snapshot});}catch{/* The current snapshot stays usable in memory. */}}
    }catch{attemptStatus='unreachable';}
    finally{lastAttempt=now();}
  }
  function refresh(force=false){
    if(pending)return pending;
    const elapsed=lastAttempt===null?Infinity:now()-lastAttempt;
    if(elapsed>=0&&elapsed<(force||attemptStatus?retryPeriod:catalogPeriod))return Promise.resolve();
    pending=fetchCatalog().finally(()=>{pending=null;});return pending;
  }
  const timestamp=value=>value===null||value===undefined?null:new Date(value).toISOString();
  async function lookup(args={}){
    if(!isObject(args)||Object.keys(args).some(k=>!['refresh','method','path','query','offset','limit'].includes(k)))throw Error('目录查询参数无效');
    const {refresh:force=false,method,path:route,query,offset=0,limit=25}=args;
    if(typeof force!=='boolean'||(method!==undefined&&!verbs.includes(method))||(route!==undefined&&!matches(safePath,route,180))||
      (query!==undefined&&(typeof query!=='string'||query.length>80))||!Number.isInteger(offset)||offset<0||offset>maxRows||!Number.isInteger(limit)||limit<1||limit>50)throw Error('目录查询参数无效');
    await refresh(force);
    const rows=(snapshot?.entries||[]).filter(e=>(!method||e.method===method)&&(!route||e.path===route)&&(!query||e.path.toLowerCase().includes(query.trim().toLowerCase())));
    return {source:catalogURL,status:snapshot?(attemptStatus?'stale':'current'):'unavailable',refreshError:attemptStatus,
      documentVersion:snapshot?.apiVersion??null,openapi:snapshot?.openapi??null,lastAttemptAt:timestamp(lastAttempt),
      lastCheckedAt:timestamp(snapshot?.checked),documentFetchedAt:timestamp(snapshot?.fetched),
      authenticatedReads:'separate_user_assignment_required',total:rows.length,nextOffset:offset+limit<rows.length?offset+limit:null,
      operations:rows.slice(offset,offset+limit).map(e=>({...e,availability:'discovered_only'}))};
  }
  return {refresh,lookup};
}

export const apiCatalog=createCatalog({file:path.join(home,'official-api-catalog.json')});