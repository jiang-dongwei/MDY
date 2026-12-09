let preferenceDraft;
const rulesDrafts=new Map();
let rulesSection='schedule';
let rulesTab='personal';
cards.set('rules',async()=>{
  const holder=el('div');holder.className='connection-main';$('body').append(holder);
  const refresh=()=>holder.isConnected&&show('rules');
  const tabs=el('div');tabs.className='rules-tabs';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','规则范围');
  for(const [key,name] of [['personal','个人偏好'],['global','全局规则']]){
    const tab=el('button',name);tab.setAttribute('aria-pressed',String(rulesTab===key));tab.onclick=()=>work(async()=>{rulesTab=key;await refresh();});tabs.append(tab);
  }
  holder.append(tabs,el('p','工作习惯：个人偏好优先，全局规则补缺。权限和必要确认不变。'));
  if(rulesTab==='personal'){await renderPreferences(holder,refresh);return;}
  const saved=await api('rulesRead');if(!holder.isConnected)return;
  const category=el('label','分类'),select=el('select');
  for(const [key,name] of Object.entries(saved.labels)){const option=el('option',name);option.value=key;select.append(option);}
  select.value=rulesSection;category.append(select);holder.append(el('p','仅本机保存，所有账号共享。'),category);
  select.onchange=()=>work(async()=>{rulesSection=select.value;await refresh();});
  const key=rulesSection;
  const editor=el('textarea');editor.setAttribute('aria-label',saved.labels[key]);editor.rows=5;editor.maxLength=key==='drawing'?12000:6000;
  editor.value=rulesDrafts.get(key)?.text??saved.sections[key];
  editor.oninput=()=>{rulesDrafts.set(key,{text:editor.value,revision:rulesDrafts.get(key)?.revision??saved.revision});};
  holder.append(editor);
  holder.append(actionButton('保存规则',async()=>{
    const submitted={section:key,text:editor.value,revision:rulesDrafts.get(key)?.revision??saved.revision};
    const next=await api('rulesSave',submitted);
    for(const [section,draft] of rulesDrafts)if(draft.revision===submitted.revision){
      if(section===key&&draft.text===submitted.text)rulesDrafts.delete(section);else draft.revision=next.revision;
    }
    await refresh();if(section==='rules')status('已保存到本机');
  },true));
  if(rulesDrafts.has(key)&&rulesDrafts.get(key).revision!==saved.revision)holder.append(actionButton('载入已保存版本',async()=>{rulesDrafts.delete(key);await refresh();}));
});
cards.set('preferences',()=>renderPreferences($('body'),()=>section==='preferences'&&show('preferences')));
async function renderPreferences(holder,refresh){
  const panel=section,saved=await api('prefsRead');if(section!==panel||!holder.isConnected)return;
  preferenceDraft??={text:saved.text,revision:saved.revision,templatePlanURL:saved.templatePlanURL};
  const label=el('label','我的偏好'),editor=el('textarea');
  editor.rows=4;editor.maxLength=4000;editor.placeholder='例如：先处理逾期，同一负责人的事项一起汇总。';
  editor.value=preferenceDraft.text;editor.oninput=()=>{preferenceDraft.text=editor.value;};
  label.append(editor);holder.append(label);
  const templateLabel=el('label','模板计划图网址'),template=el('input');template.type='url';template.value=preferenceDraft.templatePlanURL;template.maxLength=128;templateLabel.append(template);holder.append(templateLabel);
  template.oninput=()=>{preferenceDraft.templatePlanURL=template.value;};
  holder.append(el('p','个人偏好仅保存在本机，不会上传。'));
  holder.append(actionButton('保存个人偏好',async()=>{const snapshot={...preferenceDraft};const next=await api('prefsSave',snapshot);
    if(preferenceDraft?.revision===snapshot.revision){
      if(preferenceDraft.text===snapshot.text&&preferenceDraft.templatePlanURL===snapshot.templatePlanURL)preferenceDraft=null;else preferenceDraft.revision=next.revision;
    }
    await refresh();if(section===panel)status('已保存到本机');},true));
  if(preferenceDraft.revision!==saved.revision)holder.append(actionButton('载入已保存版本',async()=>{preferenceDraft=null;await refresh();}));
}
