cards.set('settings',async()=>{
    const prefs=await api('preferences');if(section!=='settings')return;
    const modeLabel=el('h2','显示模式');modeLabel.className='appearance-label';modeLabel.id='modeLabel';
    const modes=el('div');modes.className='mode-switch';modes.setAttribute('role','group');modes.setAttribute('aria-labelledby',modeLabel.id);
    const currentMode=state?.theme?.mode??prefs.mode;
    for(const [mode,label] of [['light','白天'],['dark','黑夜']]){
      const choice=actionButton(label,()=>api('mode',mode));choice.dataset.modeChoice=mode;
      choice.setAttribute('aria-pressed',String(mode===currentMode));modes.append(choice);
    }
    const colorLabel=el('h2','浏览器配色');colorLabel.className='appearance-label';colorLabel.id='colorLabel';
    const grid=el('div');grid.className='theme-grid';grid.setAttribute('role','group');grid.setAttribute('aria-labelledby',colorLabel.id);
    for(const theme of prefs.themes){
      const chip=actionButton('',()=>api('theme',theme.id));chip.dataset.theme=theme.id;chip.title=theme.name;
      chip.setAttribute('aria-label',theme.name);chip.setAttribute('aria-pressed',String(theme.id===(state?.theme?.id??prefs.theme)));
      chip.style.setProperty('--sample',theme.accent);chip.style.setProperty('--paper',theme.tint);
      chip.style.setProperty('--sample-dark',theme.dark.accent);chip.style.setProperty('--paper-dark',theme.dark.tint);
      const swatch=el('span');swatch.className='theme-swatch';chip.append(swatch,el('span',theme.name));grid.append(chip);
    }
    $('body').append(modeLabel,modes,colorLabel,grid);
    const hide=check('隐藏旧计划栏',prefs.hideSidebar);hide.onchange=()=>work(()=>api('hideSidebar',hide.checked));
});
