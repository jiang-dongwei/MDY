function renderUpdates(){$('body').replaceChildren();note('当前版本 '+state.version);
  if(state.ready){note('新版 '+state.ready+' 已准备好');for(const line of state.release?.notes?.split(/\r?\n/).filter(Boolean).slice(0,3)||[])note(line.slice(0,100));button('立即重启',()=>api('upgrade',state.ready),true);}
  else note(state.checkError||(state.checking?'正在检查更新…':'当前未发现新版'));
  button('检查更新',async()=>draw(await api('updates')));if(state.previous)button('切回 '+state.previous,()=>api('rollback'));
}
cards.set('updates',renderUpdates);
window.desk.onNotice(s=>{
  updateNotice=s;section='notice';$('drawer').hidden=false;$('title').textContent='新版 '+s.version+' 已就绪';
  $('body').replaceChildren();status('');for(const line of s.notes)note(line);
  button('立即重启',()=>api('upgrade',s.version),true);button('稍后',()=>api('dismissNotice'));
});
