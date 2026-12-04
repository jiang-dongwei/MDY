export function address(value){
  const entry=String(value||'').trim();
  if(!entry)return 'about:blank';
  const given=/^[a-z][\w+.-]*:/i.test(entry)&&!/^localhost:\d+(?:\/|$)/i.test(entry);
  let url;
  try{url=new URL(given?entry:'https://'+entry);}catch{throw Error('请输入有效的网址');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('请输入 HTTP 或 HTTPS 网址');
  return url.href;
}
export function highlights(notes){
  return String(notes||'').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#')&&!s.startsWith('http')&&!s.startsWith('[')&&!s.startsWith('<!--'))
    .map(s=>s.replace(/^(?:[-*•]|\d+[.)])\s*/,'').slice(0,100)).filter(Boolean).slice(0,3);
}
