window.MerchantTransfer={
  csv(rows){
    const quote=value=>'"'+String(typeof value==='string'&&/^\s*[=+\-@\t\r]/.test(value)?"'"+value:value??'').replaceAll('"','""')+'"';
    return '\ufeff'+rows.map(row=>row.map(quote).join(',')).join('\r\n');
  },
  parseImport(text,products,parse){
    const rows=parse(text.replace(/^\ufeff/,'')),headers=rows.shift()||[];
    const required=['外部订单号','客户','产品','数量','制作日期','交付日期','时间','交付方式'];
    if(required.some(h=>!headers.includes(h))||new Set(headers).size!==headers.length)throw Error('表头不正确，请使用下载的模板。');
    if(!rows.length||rows.length>2000)throw Error('文件需要包含 1 至 2000 行商品明细。');
    const groups=new Map();
    const dateOK=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
    rows.forEach((row,index)=>{
      const get=name=>String(row[headers.indexOf(name)]||'').trim(),id=get('外部订单号'),name=get('客户'),product=products.filter(p=>!p.archived&&p.name===get('产品'));
      const qty=Number(get('数量')),make=get('制作日期'),delivery=get('交付日期'),time=get('时间'),method=get('交付方式');
      if(!id||id.length>80||!name||name.length>100||product.length!==1||!Number.isInteger(qty)||qty<1||qty>9999||!dateOK(make)||!dateOK(delivery)||make>delivery||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!['自提','配送'].includes(method)||method==='配送'&&!get('配送地址'))throw Error('第 '+(index+2)+' 行：请检查外部编号、客户、唯一在售商品名、数量、日期、时间和交付方式。');
      const phone=get('联系电话'),address=get('配送地址'),note=get('备注');
      if(phone.length>30||address.length>500||note.length>1800)throw Error('第 '+(index+2)+' 行：电话、地址或备注过长。');
      let paid;try{paid=MerchantCloud.moneyToCents(get('已收金额')||'0');}catch{throw Error('第 '+(index+2)+' 行：已收金额格式不正确。');}
      const fields={customer_name:name,customer_phone:phone,production_date:make,delivery_date:delivery,delivery_time:time,delivery_method:method==='自提'?'pickup':'delivery',address,note:'[导入编号: '+id+']\n'+note,paid_cents:paid,confirmed:false};
      let group=groups.get(id);
      if(group&&JSON.stringify(group.fields)!==JSON.stringify(fields))throw Error('第 '+(index+2)+' 行：同一外部编号的客户、日期、收款或备注不一致。');
      if(!group){group={externalId:id,fields,items:[]};groups.set(id,group);}
      const old=group.items.find(i=>i.product_id===product[0].id);
      if(old)old.quantity+=qty;else group.items.push({product_id:product[0].id,quantity:qty});
      if(group.items.some(i=>i.quantity>9999)||group.items.length>100)throw Error('订单 '+id+' 的商品数量超出允许范围。');
    });
    return [...groups.values()].map(g=>({externalId:g.externalId,order:{...g.fields,items:g.items}}));
  },
  download(name,text,type){
    const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');
    link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
};
