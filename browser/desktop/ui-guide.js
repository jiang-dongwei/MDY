const guideOpen=new Set(['连接与账号']);
let guideScroll=0;
window.desk.onHidden(()=>{if(section==='guide')guideScroll=$('drawer').scrollTop;});
cards.set('guide',async()=>{
  const body=$('body'), marker=el('span');body.append(marker);
  const groups=await api('guideTopics');if(!marker.isConnected)return;marker.remove();
  for(const [heading,items] of groups){
    const topic=el('details');topic.className='guide-topic';topic.open=guideOpen.has(heading);
    topic.append(el('summary',heading));
    topic.ontoggle=()=>{if(topic.open)guideOpen.add(heading);else guideOpen.delete(heading);};
    for(const [id,title,text] of items){
      const box=el('div'),row=el('div'),copy=actionButton('复制',async()=>{
        await api('copyGuidePhrase',id);copy.textContent='已复制';
      });
      box.className='guide-phrase';copy.dataset.phrase=id;copy.setAttribute('aria-label','复制'+title+'话术');
      row.append(el('strong',title),copy);box.append(row,el('p',text));topic.append(box);
    }
    body.append(topic);
  }
  $('drawer').scrollTop=guideScroll;
});