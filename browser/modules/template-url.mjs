export const defaultTemplateURL='https://plan.fpgabbs.cn/?plan=00162';
export const templateURL=value=>{
  if(typeof value!=='string'||value.length>128)throw Error('请输入计划站的模板计划图网址');
  const url=value.trim();
  if(!url)return '';
  if(!/^https:\/\/plan\.fpgabbs\.cn\/\?plan=(?:\d{5}|[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})$/.test(url))throw Error('仅支持计划站根路径的计划图链接（?plan=编号）');
  return new URL(url).href;
};