'use strict';
const panelMode=location.search==='?panel=1';
document.documentElement.classList.toggle('panel',panelMode);
const drafts=new Map(),choicesById=new Map();
const $=id=>document.getElementById(id);
const api=(op,val)=>window.desk.action(op,val);
let state,section,selected,updateNotice,connected='',lastActive,tabSignature='',editingAddress=false;
function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function status(text){$('message').textContent=text||'';}
async function work(fn){try{await fn();}catch(error){status(error.message.replace(/^Error invoking remote method.*?Error: /,''));if(!panelMode)await api('panel','error');}}
function actionButton(text,fn,primary=false){const b=el('button',text);if(primary)b.className='primary';b.onclick=()=>work(async()=>{b.disabled=true;try{await fn();}finally{b.disabled=false;}});return b;}
function button(text,fn,primary=false){const b=actionButton(text,fn,primary);$('body').append(b);return b;}
function note(text){$('body').append(el('p',text));}
function input(label,value='',type='text'){const l=el('label',label),i=el('input');i.type=type;i.value=value;i.autocomplete='off';l.append(i);$('body').append(l);return i;}
function check(text,on){const l=el('label');l.className='check';const i=el('input');i.type='checkbox';i.checked=on;l.append(i,document.createTextNode(text));$('body').append(l);return i;}
const cards=new Map();
