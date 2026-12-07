import {object,text,readBatchRequest,readBatchTool} from './domains.mjs';

const resources=['projects','tasks','project-todos','work-tasks','plans'];
const browserOps=readBatchTool.inputSchema.properties.items.items.properties.op;
export const parallelReadTool={name:'mdy_parallel_reads',description:'并行读取多个已授权账号的独立 API / MCP 查询；明确指定通道，不跨通道重试。',inputSchema:object({items:{type:'array',minItems:1,maxItems:12,items:{oneOf:[
  object({accountId:text,transport:{const:'api'},resource:{enum:resources},page:{type:'integer'},size:{type:'integer'},id:text},['accountId','transport','resource']),
  object({accountId:text,transport:{const:'mcp'},op:browserOps,params:{type:'object'},target:{type:'object'}},['accountId','transport','op'])]}}},['items']),annotations:{readOnlyHint:true}};

export async function parallelReads({items},{resolve,check,call,observe,now=Date.now}){
  if(!Array.isArray(items)||items.length<1||items.length>12)throw Error('请选择 1 至 12 项只读查询');
  const prepared=items.map(item=>{
    if(typeof item?.accountId!=='string'||!/^[a-f0-9]{12}$/.test(item.accountId)||!['mcp','api'].includes(item.transport))throw Error('请选择明确的账号和通道');
    const {accountId,transport,...args}=item;
    if(transport==='api'){
      if(!resources.includes(args.resource)||Object.keys(args).some(k=>!['resource','page','size','id'].includes(k)))throw Error('请选择支持的 API 查询');
      return {accountId,transport,args};
    }
    return {accountId,transport,command:readBatchRequest({items:[args]})};
  });
  const results=[];let next=0;
  const end=now()+24000;
  await Promise.all(Array.from({length:Math.min(3,prepared.length)},async()=>{
    while(next<prepared.length){
      const index=next++,item=prepared[index],{accountId,transport}=item,deadline=()=>Math.max(1,end-now());
      const row={accountId,transport};results[index]=row;
      try{
        if(now()>=end){row.outcome='not_started';continue;}
        const cfg=resolve(accountId);
        if(transport==='api'){
          const data=await call(cfg,'xutu_official_business',{...item.args,accountId,action:'read'},deadline());
          row.outcome=data.outcome; if(data.outcome==='read')row.items=data.items;
        }else{
          await check(cfg,accountId,end);
          if(now()>=end){row.outcome='not_started';continue;}
          const ticket=await call(cfg,'xutu_read',{command:item.command},deadline());
          row.jobId=ticket.jobId;
          const receipt=await observe(cfg,ticket.jobId,end);
          row.outcome=receipt.status;
          if(receipt.status==='completed'){
            if(now()>=end)throw Error();
            await check(cfg,accountId,end);
            if(receipt.result!==undefined&&Buffer.byteLength(JSON.stringify(receipt.result))<=65536)row.result=receipt.result;
            else row.outcome='receipt_available';
          }
        }
      }catch{row.outcome='unavailable';}
    }
  }));
  return {results};
}