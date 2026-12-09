// Windows taskbar overlay, not an unread count. A hidden account must not
// advertise an update until its window joins the taskbar.
export function taskbarUpdateBadge(window,icon){
 let applied;
 return (available,visible,refresh=false)=>{
  const next=Boolean(available&&visible&&!icon.isEmpty());
  if(next===applied&&!refresh)return;
  try{
   window.setOverlayIcon(next?icon:null,next?'MDY 有可用更新':'');
   applied=next;
  }catch{applied=undefined;}
 };
}
