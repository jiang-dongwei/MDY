let preferenceDraft;
cards.set('preferences',async()=>{
  const saved=await api('prefsRead');if(section!=='preferences')return;
  preferenceDraft??={text:saved.text,revision:saved.revision};
  const label=el('label','我的通用偏好'),editor=el('textarea');
  editor.rows=4;editor.maxLength=4000;editor.placeholder='例如：先处理逾期，同一负责人的事项一起汇总。';
  editor.value=preferenceDraft.text;editor.oninput=()=>{preferenceDraft.text=editor.value;};
  label.append(editor);$('body').append(label);
  note('保存后将以上全文同步至公开 GitHub Issue：'+new URL(saved.destination).pathname.split('/').slice(1,3).join('/')+'。仅填写可公开的通用习惯。');
  const refresh=async()=>{if(section==='preferences')await show('preferences');};
  button('保存并同步',async()=>{const snapshot={...preferenceDraft};const next=await api('prefsSave',snapshot);
    if(preferenceDraft.text===snapshot.text)preferenceDraft=null;else preferenceDraft.revision=next.revision;
    await refresh();},true);
  status('同步状态 · '+saved.status);
  if(preferenceDraft.revision!==saved.revision)button('载入已保存版本',async()=>{preferenceDraft=null;await refresh();});
  if(saved.status==='待登录 GitHub'||saved.status==='待重试'){
    const token=input('GitHub 令牌（此仓库 Issues 读写权限）','','password');
    button('重新同步',async()=>{if(token.value){await api('prefsToken',token.value);token.value='';}
      else await api('prefsRetry');await refresh();});
  }
});
