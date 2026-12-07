import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {read,save} from '../common.mjs';

export const loginUsername=value=>typeof value==='string'&&/^[a-zA-Z0-9._@-]{1,100}$/.test(value);
const actorName=value=>typeof value==='string'?value.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,100):'';
export function verifiedProfiles(root,{profiles,loginInfo,canAdopt}){
  const record=p=>path.join(p.dir,'verified-account.json');
  function bound(p){try{return read(record(p));}catch(error){if(error.code==='ENOENT')return null;throw error;}}
  function describe(p){
    const login=loginInfo(p);let identity;
    try{identity=bound(p);}catch{/* Treat corrupted binding as unavailable. */}
    const account=identity?.username||login.account||'';
    return {...login,account,name:identity?.actor||account||'登录计划站'};
  }
  function owner(username,except){
    return profiles().find(p=>p.id!==except&&describe(p).account===username)?.id;
  }
  function observe(p,site,{foreground=false}={}){
    if(!loginUsername(site?.username)||!actorName(site.actor)||site.mustChangePassword)return {outcome:'unverified'};
    const username=site.username,actor=actorName(site.actor),prior=bound(p),login=loginInfo(p);
    const expected=prior?.username||login.account;
    if(login.locked||expected&&expected!==username)return {outcome:'mismatch',target:owner(username,p.id)};
    if(!expected&&(!foreground||!canAdopt(p)))return {outcome:'unbound'};
    const other=owner(username,p.id);
    if(other&&!expected)return {outcome:'duplicate',target:other};
    const index=path.join(root,'verified-profile-owners');fs.mkdirSync(index,{recursive:true});
    const claim=path.join(index,createHash('sha256').update(username).digest('hex'));
    const temp=claim+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp,p.id,{flag:'wx',mode:0o600});
    try{try{fs.linkSync(temp,claim);}catch(e){if(e.code!=='EEXIST')throw e;}}
    finally{fs.rmSync(temp,{force:true});}
    const holder=fs.readFileSync(claim,'utf8');
    if(holder!==p.id)return {outcome:'duplicate',target:profiles().some(a=>a.id===holder)?holder:undefined};
    if(prior?.actor!==actor||prior?.username!==username)save(record(p),{username,actor});
    if(foreground){
      const active=path.join(root,'active-profile.json');let old;
      try{old=read(active).id;}catch{}
      if(old!==p.id)save(active,{id:p.id});
    }
    return {outcome:'verified',username,actor};
  }
  return {bound,describe,observe,owner,canAdopt};
}