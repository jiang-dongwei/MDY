let guideSection='账号';
const guideSections=['账号','连接','对话','功能'];
cards.set('guide',async()=>{
  const body=$('body'), phrases=await api('guidePhrases');
  if(section!=='guide')return;
  body.replaceChildren();
  const topics=el('div');
  topics.className='guide-topics';
  topics.setAttribute('role','group');
  topics.setAttribute('aria-label','使用说明章节');
  for(const name of guideSections){
    const tab=actionButton(name,()=>{guideSection=name;return show('guide');});
    tab.setAttribute('aria-pressed',String(guideSection===name));
    topics.append(tab);
  }
  body.append(topics);
  function picture(file,alt){
    const img=el('img');img.className='guide-picture';img.src='guide/'+file+'.png';img.alt=alt;
    body.append(img);
  }
  function phrase(id,title){
    const card=el('div'),row=el('div');
    card.className='guide-phrase';row.append(el('strong',title));
    const copy=actionButton('复制',async()=>{
      await api('copyGuidePhrase',id);copy.textContent='已复制';
      setTimeout(()=>{copy.textContent='复制';},2000);
    });
    copy.dataset.phrase=id;copy.setAttribute('aria-label','复制'+title+'话术');row.append(copy);
    card.append(row,el('p',phrases[id]));body.append(card);
  }
  if(guideSection==='账号'){
    note('首次使用：点「账号」→「添加账号」，保存账号和密码。多账号时点「切换」，核对目标账号旁的「当前」。');
    picture('accounts','账号列表中的当前账号、切换和添加账号按钮');
  }else if(guideSection==='连接'){
    note('侧栏点「连接」，选好账号再点「连接」。保持浏览器打开，在支持本机 MCP 的 AI 中发送下句话。');
    phrase('connect','首次核验');
    picture('connect','勾选本次使用的账号后点连接');
    note('已授权账号显示未登录？有保存资料时点「登录并核验」，按提示处理密码或本人验证。');
    note('找不到工具？先粘贴下方话术，再点「连接」→「复制 AI 连接配置」，一起发给 AI。当前对话仍未加载工具时，在同一项目内新开对话。');
    phrase('setup','配置连接');
  }else if(guideSection==='对话'){
    note('优先选能保留项目上下文的 AI。同一项目沿用原对话，进度以计划站最新记录为准。');
    phrase('follow','继续跟进');phrase('correct','修改有误');
    note('修改前核对账号、编号和改前改后值。本轮提示「1＝提交」时，回复 1，再让 AI 回读结果。');
  }else{
    note('复制：打开目标计划站网页，点侧栏「复制」。看到「网页 DOM 已复制」后，可用 Ctrl+V 粘贴完整网页 HTML。');
    note('偏好：保存个人习惯。开启 GitHub 同步后，内容会出现在公开 Issue。');
    note('下载：从网页下载文件，无需 MCP；地址栏旁的「下载」可查看进度和保存位置。');
    note('反馈：可预览后提交到公开 GitHub Issue。自动报告默认开启，未授权 GitHub 反馈不会发送。');
    note('AI 工具：mdy_feedback 提交反馈，mdy_site → site.permissions 核对权限，mdy_receipt 用原任务编号查回执。');
    note('设置：更换配色、隐藏旧计划栏。');
    note('GitHub：打开项目仓库。');
    note('更新：新版下载好后点「立即重启」，重开后核对版本。');
    picture('updates','更新面板中的立即重启按钮');
  }
  $('drawer').scrollTop=0;
});
