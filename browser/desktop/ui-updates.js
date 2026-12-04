function renderUpdates(){$('body').replaceChildren();note('当前版本 '+state.version);
  if(state.ready){note('新版 '+state.ready+' 已准备好');for(const line of state.release?.notes?.split(/\r?\n/).filter(Boolean).slice(0,3)||[])note(line.slice(0,100));button('立即重启',()=>api('upgrade',state.ready),true);}
  else if(state.checkError)note('更新失败 · '+state.checkError);
  else note(state.checking?'正在检查更新…':state.lastCheck?'已是最新版 · '+state.lastCheck:'尚未检查更新');
  button('检查更新',async()=>draw(await api('updates')));if(state.previous)button('切回 '+state.previous,()=>api('rollback'));
}
cards.set('updates',renderUpdates);
window.desk.onNotice(s=>{
  updateNotice=s;$('accountBack').hidden=true;section='notice';$('drawer').hidden=false;$('title').textContent='新版 '+s.version+' 已就绪';
  $('body').replaceChildren();status('');for(const line of s.notes)note(line);
  button('立即重启',()=>api('upgrade',s.version),true);button('10 分钟后提醒',()=>api('dismissNotice'));
});
