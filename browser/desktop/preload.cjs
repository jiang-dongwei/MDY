const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desk',{
  action:(name,value)=>ipcRenderer.invoke('desk:action',name,value),
  onPanel:fn=>ipcRenderer.on('desk:panel',(_e,k)=>fn(k)),
  onHidden:fn=>ipcRenderer.on('desk:hidden',()=>fn()),
  onNotice:fn=>ipcRenderer.on('desk:notice',(_e,value)=>fn(value)),
  onOfficialPrepared:fn=>ipcRenderer.on('desk:official-prepared',()=>fn()),
  onIdentityChanged:fn=>ipcRenderer.on('desk:identity-changed',()=>fn()),
  onAddress:fn=>ipcRenderer.on('desk:address',()=>fn()),
  onDownloads:fn=>ipcRenderer.on('desk:downloads',(_e,rows)=>fn(rows)),
  onState:fn=>ipcRenderer.on('desk:state',(_event,state)=>fn(state))
});
