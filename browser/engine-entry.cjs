const {app}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {spawn}=require('node:child_process');
const versionDir=path.resolve(process.resourcesPath,'../..');
if(process.argv.some(arg=>/^[a-f0-9]{12}$/.test(arg))){
  import(pathToFileURL(path.join(versionDir,'browser','desktop','main.mjs')).href).catch(()=>app.exit(1));
}else{
  const installDir=process.env.MDY_BROWSER_HOME||path.resolve(versionDir,'../..');
  const child=spawn(path.join(installDir,'MDYPlan.exe'),[],{windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,MDY_BROWSER_HOME:installDir}});
  child.once('spawn',()=>{child.unref();app.exit(0);});child.once('error',()=>app.exit(1));
}
