{
  const key=$('downloadsKey');
  const activeStates=new Set(['choosing','progressing','interrupted']);
  const labels={choosing:'等待选择保存位置',progressing:'下载中',interrupted:'下载暂时中断。如未自动继续，可取消后从网页重试。',
    completed:'已完成',cancelled:'已取消',failed:'下载中断。请检查网络、磁盘空间或保存位置的权限，然后从网页重试。'};
  const rows=new Map();
  let snapshot=[],list,empty;
  const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1});
  function size(bytes){
    const unit=['B','KB','MB','GB','TB'];let index=0;
    while(bytes>=1024&&index<unit.length-1){bytes/=1024;index++;}
    return `${number.format(bytes)} ${unit[index]}`;
  }
  function render(){
    if(section!=='downloads'||!list?.isConnected)return;
    empty.hidden=snapshot.length>0;
    const ids=new Set(snapshot.map(row=>row.id));
    for(const [id,{article}] of rows)if(!ids.has(id)){article.remove();rows.delete(id);}
    let next=list.firstChild;
    for(const row of snapshot){
      if(!rows.has(row.id)){
        const article=el('article'),name=el('strong'),label=el('p'),meter=el('progress'),where=el('p');
        article.className='download-row';where.className='download-path';
        label.setAttribute('role','status');
        meter.setAttribute('aria-label','下载进度');
        const cancel=actionButton('取消下载',()=>api('cancelDownload',row.id));
        const reveal=actionButton('在文件夹中显示',()=>api('revealDownload',row.id));
        article.append(name,label,meter,where,cancel,reveal);
        rows.set(row.id,{article,name,label,meter,where,cancel,reveal});
      }
      const {article,name,label,meter,where,cancel,reveal}=rows.get(row.id);
      // Update existing rows so progress doesn't steal focus from a button.
      if(article!==next)list.insertBefore(article,next);else next=next.nextSibling;
      const known=row.total>0,downloading=row.state==='progressing';
      const filename=row.name||'下载文件',message=labels[row.state];
      if(name.textContent!==filename)name.textContent=filename;
      if(label.textContent!==message)label.textContent=message;
      meter.hidden=!downloading;
      if(known){meter.max=row.total;meter.value=row.received;}else meter.removeAttribute('value');
      let detail='';
      if(downloading)detail=`${size(row.received)}${known?` / ${size(row.total)} · ${Math.min(100,Math.floor(row.received/row.total*100))}%`:''}`;
      if(row.savePath)detail+=(detail?'\n':'')+`${row.state==='completed'?'已保存到':'保存位置'}：${row.savePath}`;
      if(where.textContent!==detail)where.textContent=detail;
      where.hidden=!detail;
      cancel.hidden=!downloading&&row.state!=='interrupted';
      reveal.hidden=row.state!=='completed'||!row.savePath;
    }
  }
  function receive(downloads){
    snapshot=downloads;
    const busy=snapshot.some(row=>activeStates.has(row.state));
    key.classList.toggle('download-active',busy);
    key.setAttribute('aria-label',busy?'下载（有未完成的下载）':'下载');
    render();
  }
  window.desk.onDownloads(receive);
  window.desk.onState(s=>key.setAttribute('aria-expanded',String(s.openPanel==='downloads')));
  key.onclick=()=>work(()=>api('panel','downloads'));
  cards.set('downloads',async()=>{
    $('title').textContent='下载';
    note('仅显示当前会话的下载记录。完成后可在文件夹中查看，文件不会自动打开。');
    empty=el('p','当前会话还没有下载记录。');list=el('div');list.className='download-list';
    rows.clear();$('body').append(empty,list);render();
    const before=snapshot,opened=list,result=await api('downloads');
    if(snapshot===before&&opened===list)receive(result);
  });
}