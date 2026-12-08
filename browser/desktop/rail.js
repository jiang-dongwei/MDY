async function show(key,preserve=false){
  if(!key){await api('dismiss');return;}
  section=key;
  $('accountBack').hidden=!['login','apiSettings'].includes(key);
  $('drawer').hidden=false;
  if(!preserve)status('');
  $('body').replaceChildren();
  $('title').textContent=({guide:'教程',connect:'连接',apiSettings:'API 设置',accounts:'账号',login:'登录计划站',preferences:'偏好',updates:'更新',settings:'设置',error:'提示'})[key];
  await cards.get(key)?.();
}
let copyStatusTimer;
const copyButton=document.querySelector('[data-op=copyDom]');
copyButton.onclick=async()=>{
  clearTimeout(copyStatusTimer);
  copyButton.disabled=true;
  const notice=$('copyStatus');
  notice.textContent='正在复制 DOM…';
  try{await api('copyDom');notice.textContent='网页 DOM 已复制';}
  catch(error){notice.textContent=error.message.replace(/^Error invoking remote method.*?Error: /,'');}
  finally{copyButton.disabled=false;copyStatusTimer=setTimeout(()=>{notice.textContent='';},6500);}
};
for(const b of document.querySelectorAll('[data-op]:not([data-op=copyDom])'))b.onclick=()=>work(()=>b.dataset.op==='github'?api(b.dataset.op):api('panel',b.dataset.op));
$('accountBack').onclick=()=>work(()=>api('panel',section==='apiSettings'?'connect':'accounts'));
$('dismiss').onclick=()=>work(()=>api('dismiss'));
window.desk.onPanel(key=>{
  updateNotice=null;work(()=>show(key));
});
window.desk.onHidden(()=>{updateNotice=null;});
window.desk.onHidden(()=>{if(section==='login')for(const field of $('body').querySelectorAll('input[type=password]'))field.value='';});
if(panelMode){
  new ResizeObserver(()=>api('resizePanel',Math.ceil($('drawer').getBoundingClientRect().height)+2)).observe($('drawer'));
  document.addEventListener('keydown',e=>{if(e.key==='Escape')api('dismiss');});
}else{
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('[data-op],#downloadsKey'))api('dismiss');});
}
window.desk.onAddress(locationFocus);
window.desk.onState(draw);api('state').then(draw).catch(e=>status(e.message));
