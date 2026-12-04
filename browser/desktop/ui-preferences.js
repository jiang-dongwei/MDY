let preferenceDraft;
cards.set('preferences',async()=>{
  const saved=await api('prefsRead');if(section!=='preferences')return;
  preferenceDraft??={text:saved.text,revision:saved.revision,share:saved.share};
  const label=el('label','我的偏好'),editor=el('textarea');
  editor.rows=4;editor.maxLength=4000;editor.placeholder='例如：先处理逾期，同一负责人的事项一起汇总。';
  editor.value=preferenceDraft.text;editor.oninput=()=>{preferenceDraft.text=editor.value;};
  label.append(editor);$('body').append(label);
  const share=check('自动同步到公开 GitHub Issue',preferenceDraft.share);
  const target=el('p','公开位置 · '+new URL(saved.destination).pathname.split('/').slice(1,3).join('/'));target.hidden=!share.checked;$('body').append(target);
  share.onchange=()=>{preferenceDraft.share=share.checked;target.hidden=!share.checked;};
  const refresh=async()=>{if(section==='preferences')await show('preferences');};
  button('保存个人偏好',async()=>{const snapshot={...preferenceDraft};const next=await api('prefsSave',snapshot);
    if(preferenceDraft.text===snapshot.text&&preferenceDraft.share===snapshot.share)preferenceDraft=null;else preferenceDraft.revision=next.revision;
    await refresh();},true);
  status('同步状态 · '+saved.status);
  if(preferenceDraft.revision!==saved.revision)button('载入已保存版本',async()=>{preferenceDraft=null;await refresh();});
  if(saved.status==='待登录 GitHub'||saved.status==='待重试'){
    const token=input('GitHub 令牌（此仓库 Issues 读写权限）','','password');
    button('重新同步',async()=>{if(token.value){await api('prefsToken',token.value);token.value='';}
      else await api('prefsRetry');await refresh();});
  }
});
