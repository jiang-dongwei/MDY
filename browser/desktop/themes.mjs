export const themes=[
  ['jade','松绿','#185b45','#e8f2ec'],['sage','鼠尾草','#49623d','#eef2e5'],
  ['teal','青瓷','#196766','#e1f2ef'],['sea','海蓝','#165f88','#e4f2fa'],
  ['sky','晴空','#365da0','#eaf1fc'],['indigo','靛青','#434784','#ededfa'],
  ['violet','紫藤','#684491','#f2ecfa'],['plum','梅紫','#854268','#f8edf4'],
  ['rose','玫瑰','#943951','#faeaef'],['coral','珊瑚','#964c38','#fbece6'],
  ['amber','琥珀','#875519','#fff1d9'],['sand','沙丘','#73603b','#f4efdf'],
  ['coffee','咖啡','#74503e','#f3ebe5'],['slate','雾蓝','#445c72','#e9eef3'],
  ['graphite','石墨','#414951','#eef0f2'],['olive','橄榄','#626329','#f1f2df']
].map(([id,name,accent,tint])=>({id,name,accent,tint}));

export const appearanceModes=['light','dark'];

function mix(color,base,weight){
  const channels=hex=>hex.slice(1).match(/../g).map(s=>parseInt(s,16));
  const background=channels(base);
  return '#'+channels(color).map((c,i)=>Math.round(c*weight+background[i]*(1-weight)).toString(16).padStart(2,'0')).join('');
}

export function appearanceChoices(value){
  return {theme:themes.find(t=>t.id===value?.theme)?.id||themes[0].id,mode:value?.mode==='dark'?'dark':'light'};
}

export function shellTheme(value){
  const {theme,mode}=appearanceChoices(value);
  const {id,accent,tint}=themes.find(t=>t.id===theme);
  return mode==='dark'
    ? {id,mode,accent:mix(accent,'#ffffff',.44),tint:mix(accent,'#17191e',.22)}
    : {id,mode,accent,tint};
}

export const themeSamples=themes.map(theme=>({...theme,dark:shellTheme({theme:theme.id,mode:'dark'})}));

export function changeAppearance(current,field,value){
  if(field==='theme'?!themes.some(t=>t.id===value):field!=='mode'||!appearanceModes.includes(value)){
    throw Error(field==='theme'?'配色无效':'显示模式无效');
  }
  return {...appearanceChoices(current),[field]:value};
}
