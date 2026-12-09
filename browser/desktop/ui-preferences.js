let preferenceDraft;
let rulesDraft;
cards.set('rules',async()=>{
  const holder=el('div');holder.className='connection-main';$('body').append(holder);
  const saved=await api('rulesRead');if(!holder.isConnected)return;
  const label=el('label','本机操作规则'),editor=el('textarea');editor.rows=5;editor.maxLength=6000;
  editor.value=rulesDraft?.text??saved.text;editor.oninput=()=>{rulesDraft={text:editor.value,revision:rulesDraft?.revision??saved.revision};};
  label.append(editor);holder.append(label,el('p','全账号共享，仅本机保存。不改变核验、权限或确认要求。'));
  const refresh=()=>holder.isConnected&&show('rules');
  holder.append(actionButton('保存规则',async()=>{
    const submitted={text:editor.value,revision:rulesDraft?.revision??saved.revision};
    const next=await api('rulesSave',submitted);
    if(rulesDraft?.text===submitted.text)rulesDraft=null;else if(rulesDraft)rulesDraft.revision=next.revision;
    await refresh();if(section==='rules')status('已保存到本机');
  },true),actionButton('重新读取',async()=>{rulesDraft=null;await refresh();}));
});
cards.set('preferences',async()=>{
  const saved=await api('prefsRead');if(section!=='preferences')return;
  preferenceDraft??={text:saved.text,revision:saved.revision,templatePlanURL:saved.templatePlanURL};
  const label=el('label','我的偏好'),editor=el('textarea');
  editor.rows=4;editor.maxLength=4000;editor.placeholder='例如：先处理逾期，同一负责人的事项一起汇总。';
  editor.value=preferenceDraft.text;editor.oninput=()=>{preferenceDraft.text=editor.value;};
  label.append(editor);$('body').append(label);
  const template=input('模板计划图网址',preferenceDraft.templatePlanURL,'url');template.maxLength=128;
  template.oninput=()=>{preferenceDraft.templatePlanURL=template.value;};
  note('个人偏好仅保存在本机，不会上传。');
  const refresh=async()=>{if(section==='preferences')await show('preferences');};
  button('保存个人偏好',async()=>{const snapshot={...preferenceDraft};const next=await api('prefsSave',snapshot);
    if(preferenceDraft?.revision===snapshot.revision){
      if(preferenceDraft.text===snapshot.text&&preferenceDraft.templatePlanURL===snapshot.templatePlanURL)preferenceDraft=null;else preferenceDraft.revision=next.revision;
    }
    await refresh();if(section==='preferences')status('已保存到本机');},true);
  if(preferenceDraft.revision!==saved.revision)button('载入已保存版本',async()=>{preferenceDraft=null;await refresh();});
});
