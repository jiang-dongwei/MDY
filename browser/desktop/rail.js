async function show(key,preserve=false){
  if(!key){await api('dismiss');return;}
  section=key;
  $('accountBack').hidden=!['edit','add'].includes(key);
  $('drawer').hidden=false;
  if(!preserve)status('');
  $('body').replaceChildren();
  $('title').textContent=({connect:'连接 AI',accounts:'账号',edit:'账号资料',add:'添加账号',preferences:'偏好',updates:'更新',settings:'设置',error:'提示'})[key];
  await cards.get(key)?.();
}
for(const b of document.querySelectorAll('[data-op]'))b.onclick=()=>work(()=>['github','guide'].includes(b.dataset.op)?api(b.dataset.op):api('panel',b.dataset.op));
$('accountBack').onclick=()=>work(()=>show('accounts'));
$('dismiss').onclick=()=>work(()=>api('dismiss'));
window.desk.onPanel(key=>{
  updateNotice=null;work(()=>show(key));
});
window.desk.onHidden(()=>{updateNotice=null;});
if(panelMode){
  new ResizeObserver(()=>api('resizePanel',Math.ceil($('drawer').getBoundingClientRect().height)+2)).observe($('drawer'));
  document.addEventListener('keydown',e=>{if(e.key==='Escape')api('dismiss');});
}else{
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('[data-op]'))api('dismiss');});
}
window.desk.onAddress(locationFocus);
window.desk.onState(draw);api('state').then(draw).catch(e=>status(e.message));
