const companyBoard=/^(?:BR|CO|MA|MP|TE)/;
const nonblank=value=>typeof value==='string'&&Boolean(value.trim());

function refuse(code,message,fields){
 throw Object.assign(Error(message),{code,outcome:'not_executed',diagnostic:{fields,automaticRetry:false}});
}

// Mirror known official form branches; the server still validates the full name.
export function validateTaskForm(payload,input,original,action,meta){
 const create=action==='create',fpga=payload.type==='FPGA工程',typeChanged=original?.type!==payload.type;
 const given=field=>Object.hasOwn(input,field);
 const changed=field=>given(field)&&payload[field]!==original?.[field];
 if(changed('wxNumber')&&nonblank(payload.wxNumber)&&!meta.wxPeople?.some?.(w=>w.number===payload.wxNumber))
  refuse('INVALID_SCHEMA','参与外协必须使用 records.meta.wxPeople 返回的当前编号；没有外协可留空。',['wxNumber']);
 if(!fpga&&changed('boardSource'))
  refuse('UNSUPPORTED_BY_SITE','官网只在 FPGA工程开放板卡来源。其他任务类型请核对官网表单。',['boardSource']);
 if(!fpga&&typeChanged)delete payload.boardSource;
 const source=fpga?payload.boardSource??'company':null;
 if(fpga&&(create||typeChanged||changed('boardSource')||changed('boardName'))){
  if(source==='none'){
   if(changed('boardName')&&nonblank(payload.boardName))
    refuse('INVALID_SCHEMA','选择「暂无板卡」时，官网隐藏板卡名称，请不要同时填写。',['boardSource','boardName']);
   delete payload.boardName;
  }else if(source==='customer'){
   if(!nonblank(payload.boardName))refuse('INVALID_SCHEMA','请填写客户提供的板卡名称或型号，无需公司板卡编号。',['boardSource','boardName']);
  }else if(nonblank(payload.boardName)&&!companyBoard.test(payload.boardName.trim())){
   refuse('INVALID_SCHEMA','公司板卡请核对 records.boardPage 中的实际编号及正式名称；不要编造编号。若是客户板卡，改选 boardSource: customer。',['boardSource','boardName']);
  }
 }
 if(payload.type==='生产任务'&&(create||typeChanged||changed('boardName'))&&
    nonblank(payload.boardName)&&!companyBoard.test(payload.boardName.trim()))
  refuse('UNSUPPORTED_BY_SITE','此任务类型的官网表单没有「客户板卡」来源选项。请使用已核实的真实板卡全称；不要添加虚构的公司编号。',['type','boardName']);
 return fpga?{boardSource:source,boardSourceOptions:['company','customer','none'],
  boardNameLabel:source==='customer'?'客户板卡名称或型号':source==='none'?null:'板子全称'}:{boardSource:null,boardSourceOptions:[]};
}