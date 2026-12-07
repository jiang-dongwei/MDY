function locationFocus(){$('address').focus();$('address').select();}
function draw(s){
  state=s;
  const root=document.documentElement;
  root.style.setProperty('--caption-height',s.captionHeight+'px');
  root.style.setProperty('--toolbar-height',s.toolbarHeight+'px');
  for(const button of document.querySelectorAll('#rail [data-op]:not([data-op=github],[data-op=copyDom])')){
    button.setAttribute('aria-expanded',String(s.openPanel===button.dataset.op));
  }
  if(s.theme){
    root.dataset.mode=s.theme.mode;
    root.style.setProperty('--accent',s.theme.accent);root.style.setProperty('--tint',s.theme.tint);
    for(const chip of document.querySelectorAll('[data-theme]'))chip.setAttribute('aria-pressed',String(chip.dataset.theme===s.theme.id));
    for(const button of document.querySelectorAll('[data-mode-choice]'))button.setAttribute('aria-pressed',String(button.dataset.modeChoice===s.theme.mode));
  }
  const tab=s.tabs.find(t=>t.id===s.active);
  if(lastActive!==s.active||!editingAddress)$('address').value=tab?.url==='about:blank'?'':tab?.url||'';
  lastActive=s.active;$('back').disabled=!tab?.back;$('forward').disabled=!tab?.forward;
  const signature=JSON.stringify([s.active,s.tabs.map(t=>[t.id,t.title])]);
  if(signature!==tabSignature){tabSignature=signature;$('tabs').replaceChildren();
    for(const t of s.tabs){const item=el('div'),pick=el('button',t.title),close=el('button','×');
      item.className='tab'+(t.id===s.active?' active':'');pick.setAttribute('role','tab');pick.setAttribute('aria-selected',String(t.id===s.active));pick.title=t.title;
      pick.onclick=()=>work(()=>api('tab',t.id));close.className='close';close.setAttribute('aria-label','关闭 '+t.title);close.onclick=()=>work(()=>api('closeTab',t.id));
      item.append(pick,close);$('tabs').append(item);if(t.id===s.active)item.scrollIntoView({block:'nearest'});}
  }
  $('updateKey').classList.toggle('has-update',!!s.ready);
  if(panelMode&&section==='updates'&&!updateNotice)renderUpdates();if(s.error)status(s.error);
}
$('plus').onclick=()=>work(async()=>{await api('newTab');locationFocus();});
$('address').onfocus=()=>{editingAddress=true;};$('address').onblur=()=>{editingAddress=false;};
$('navigation').onsubmit=e=>{e.preventDefault();work(async()=>{await api('navigate',$('address').value);$('address').blur();});};
for(const id of ['back','forward','refresh'])$(id).onclick=()=>work(()=>api(id));
