const feedbackStatusText={disabled:'已关闭自动反馈。',auth_required:'待授权：不会自动发帖。',lookup_failed:'暂时无法在 GitHub 查重，不会发帖。',rejected:'GitHub 未接受提交，请检查授权和仓库权限。',cooldown:'距离最近一次提交未满 24 小时。',waiting_for_signal:'已达到检查次数，等待可重复的故障。',monitoring:'正在等待符合条件的操作。'};
let feedbackPage;
function feedbackNotice(){note('公开发布到 GitHub：jiang-dongwei/MDY。帖子会显示用于发布的 GitHub 用户名。不要填写公司资料、账号、日志或密钥。');}
async function renderFeedback(){
  const page={};feedbackPage=page;
  const prefs=await api('feedback',{action:'status'});
  if(section!=='feedback'||feedbackPage!==page)return;
  $('body').replaceChildren();feedbackNotice();
  const enabled=check('自动公开反馈（默认开启）',prefs.enabled);
  enabled.onchange=()=>work(async()=>{
    enabled.disabled=true;
    try{await api('feedbackToggle',enabled.checked);await renderFeedback();}
    finally{enabled.disabled=false;}
  });
  note(`每完成 ${prefs.cadence} 次有效 MCP 业务操作检查一次，只报告重复出现的已知故障类别、操作模块和浏览器版本。没有新故障不发；本机 24 小时最多尝试 1 次。`);
  note((feedbackStatusText[prefs.status]||'')+(prefs.enabled&&prefs.authorization?` 当前 ${prefs.completed}/${prefs.cadence} 次。`:''));
  if(prefs.lastReport?.status==='unknown')note('上次自动提交结果未确认，不会重发同一故障。');
  else if(prefs.lastReport?.url)button('查看最近核实的 Issue',()=>api('feedbackOpen',prefs.lastReport.url));
  button('填写手动反馈',()=>editFeedback(),true);
  if(prefs.status==='auth_required')button('打开 GitHub 空白 Issue 表单',()=>api('feedbackForm'));
  button(prefs.authorization?'管理 GitHub 发帖授权':'授权 GitHub 发帖',()=>editFeedbackAuth(prefs));
}
function editFeedbackAuth(prefs){
  feedbackPage={};$('body').replaceChildren();status('');feedbackNotice();
  note('仅为本产品的公开 Issue 发帖授权，不会使用仅供偏好同步的凭据。授权后，开启的自动反馈无需逐次确认。');
  if(prefs.authorization)note('当前方式：'+(prefs.authorization==='cli'?'已登录的 GitHub CLI':'此用途专用令牌')+'。');
  const token=input('GitHub 访问令牌（可选）','','password');
  token.maxLength=2048;
  note('建议使用本机已登录的 gh。也可在 GitHub 创建仅限此仓库 Issues 读写的专用令牌，设置较短有效期，在下方仅于本机输入，不要发到聊天。若不能授予该权限，请使用手动表单；自动反馈仍显示待授权。');
  note('可在此撤销本机授权，也可在 GitHub 撤销令牌。');
  button('授权使用已登录的 gh',async()=>{await api('feedbackAuth',{mode:'cli'});await renderFeedback();},true);
  button('打开 GitHub 最小权限令牌设置',()=>api('feedbackTokenHelp'));
  button('授权使用专用令牌',async()=>{
    const value=token.value;token.value='';await api('feedbackAuth',{mode:'token',token:value});await renderFeedback();
  });
  if(prefs.authorization)button('撤销本机发帖授权',async()=>{await api('feedbackAuth',{mode:'revoke'});await renderFeedback();});
  button('返回反馈',renderFeedback);
}
function editFeedback(previous={}){
  const page={};feedbackPage=page;$('body').replaceChildren();status('');feedbackNotice();
  const title=input('标题',previous.title||'');title.maxLength=120;
  const label=el('label','正文'),text=el('textarea');text.maxLength=3200;text.rows=4;text.value=previous.body||'';
  label.append(text);$('body').append(label);
  button('预览公开反馈',async()=>{
    const args={title:title.value,body:text.value};
    const result=await api('feedback',{action:'prepare',...args});
    if(section==='feedback'&&feedbackPage===page)previewFeedback(result,args);
  },true);
  button('返回反馈',renderFeedback);
}
function previewFeedback(draft,previous){
  if(draft.status!=='prepared'){showFeedbackReceipt(draft,previous);return;}
  const page={};feedbackPage=page;$('body').replaceChildren();status('');
  note('发布目的地（公开）：'+draft.destination);note('标题：'+draft.title);note('正文：');
  const preview=el('pre',draft.body);preview.className='feedback-preview';$('body').append(preview);
  const edit=actionButton('返回编辑',()=>editFeedback(previous));
  const submit=actionButton('确认公开发布',async()=>{
    edit.disabled=true;
    try{
      const result=await api('feedback',{action:'submit',draftId:draft.draftId,approval:'确认公开发布'});
      if(section==='feedback'&&feedbackPage===page)showFeedbackReceipt(result,previous,draft);
    }finally{edit.disabled=false;}
  },true);
  $('body').append(submit,edit);
}
function showFeedbackReceipt(receipt,previous,draft){
  feedbackPage={};$('body').replaceChildren();status('');
  const {status:outcome,draftId,url,editableForm}=receipt;
  note(outcome==='published'?'已在 GitHub 回读确认。':receipt.message||'尚未发布。');
  if(url)button(outcome==='published'?'查看已发布的 Issue':'查看可能对应的 Issue',()=>api('feedbackOpen',url));
  if(editableForm){
    if(draft){
      input('标题（可选中复制）',draft.title).readOnly=true;
      const label=el('label','正文（可选中复制）'),text=el('textarea');text.readOnly=true;text.rows=4;text.value=draft.body;
      label.append(text);$('body').append(label);
    }
    button('打开 GitHub 空白 Issue 表单',()=>api('feedbackForm'),true);
  }
  if(draftId&&['unknown','form_ready'].includes(outcome))button('只核对原草稿',async()=>{
    const page=feedbackPage,result=await api('feedback',{action:'check',draftId});
    if(section==='feedback'&&feedbackPage===page)showFeedbackReceipt(result,previous,draft);
  });
  if(outcome==='rejected')button('返回编辑',()=>editFeedback(previous));
  button('返回反馈',renderFeedback);
}
cards.set('feedback',renderFeedback);