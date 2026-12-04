cards.set('settings',async()=>{
    const prefs=await api('preferences');if(section!=='settings')return;
    const grid=el('div');grid.className='theme-grid';grid.setAttribute('role','group');grid.setAttribute('aria-label','浏览器配色');
    for(const theme of prefs.themes){
      const chip=actionButton('',()=>api('theme',theme.id));chip.dataset.theme=theme.id;chip.title=theme.name;
      chip.setAttribute('aria-label',theme.name);chip.setAttribute('aria-pressed',String(theme.id===prefs.theme));
      chip.style.setProperty('--sample',theme.accent);chip.style.setProperty('--paper',theme.tint);
      const swatch=el('span');swatch.className='theme-swatch';chip.append(swatch,el('span',theme.name));grid.append(chip);
    }
    $('body').append(grid);
    const hide=check('隐藏旧计划栏',prefs.hideSidebar);hide.onchange=()=>work(()=>api('hideSidebar',hide.checked));
    button('查看日志',async()=>{const rows=await api('logs');status(rows.slice(-20).reverse().map(r=>new Date(r.time).toLocaleString()+'  '+r.text).join('\n')||'暂无日志');});
});
