/* Cloud-only product/order screens. Never read the local demo's state. */
window.createCloudCommerce=function(ctx){
  let products=[],orders=[],count=0,offset=0,deliveryStart='',deliveryEnd='',orderSort='desc',search='',editor=null,detail=null,events=[],importRows=[];
  const api=()=>ctx.service(),shop=()=>ctx.workspace().shop.id;
  const money=n=>'¥'+(Number(n)/100).toFixed(2);
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const button=(label,action,id='',extra='')=>`<button type="button" class="btn ${extra.includes('data-primary')?'primary':''}" data-commerce="${action}" data-id="${esc(id)}" ${extra}>${label}</button>`;
  const text=(label,name,value='',extra='')=>`<label class="field">${label}<input name="${name}" value="${esc(value)}" ${extra}></label>`;
  const catalogProduct=id=>products.find(p=>p.id===id);
  const sortedItems=o=>(o.items||[]).slice().sort((a,b)=>a.position-b.position);
  const statusTag=o=>{const [tone,label]=o.cancelled?['cancelled','已取消']:!o.confirmed?['confirmation','待确认']:o.stage===2?['complete','已交付']:o.stage===1?['pickup','待取货']:['packing','待包装'];return `<span class="tag status-tag status-tag--${tone}">${label}</span>`;};
  const pendingNotice=()=>api().pendingLocal()?`<div class="notice cloud-pending" role="status"><span>上一次提交结果尚未确认。先确认结果，再继续录入，避免重复创建。</span>${button('确认上次提交结果','retry')}</div>`:'';
  const plus=()=>['plus','pro'].includes(ctx.workspace().access?.tier);
  function reset(preserveView=false){products=[];orders=[];count=0;if(!preserveView){offset=0;deliveryStart='';deliveryEnd='';orderSort='desc';search='';}editor=null;detail=null;events=[];importRows=[];}
  async function hydrate(w=ctx.workspace()){
    if(!w?.shop)return;const ticket=ctx.epoch();
    const [catalog,list]=await Promise.all([api().catalog(w.shop.id),api().orders(w.shop.id,{offset,startDate:deliveryStart,endDate:deliveryEnd,sort:orderSort,search})]);
    if(ticket!==ctx.epoch())return;
    products=catalog;orders=list.rows;count=list.count;
    if(editor?.type==='product'&&editor.row.id)editor.row=structuredClone(products.find(p=>p.id===editor.row.id)||editor.row);
    if(detail)detail=orders.find(o=>o.id===detail.id)||detail;
  }
  async function queryChange(next){
    const previous={offset,deliveryStart,deliveryEnd,orderSort,search};
    ({offset,deliveryStart,deliveryEnd,orderSort,search}={...previous,...next});
    try{await hydrate();}catch(e){({offset,deliveryStart,deliveryEnd,orderSort,search}=previous);throw e;}
  }
  function productList(){return pendingNotice()+'<div class="notice">标准产品按每批配方计算原料，混合礼盒会自动展开为单品。修改配方后会影响实时预览，已生成制作单保留当时的数量快照。</div><div class="productgrid">'+products.map(p=>'<article class="productcard"><div class="productart">'+(p.photo_url?'<img class="product-photo" src="'+esc(p.photo_url)+'" alt="'+esc(p.name)+'" onerror="this.hidden=true">':'<span class="cloud-product-placeholder">'+esc(p.emoji||p.name.slice(0,1))+'</span>')+'<span class="tag '+(p.archived?'':p.kind==='gift'||p.recipe.length?'green':'red')+'">'+(p.archived?'已归档':p.kind==='gift'?'组合礼盒':p.recipe.length?'配方已配置':'待配置配方')+'</span></div><div class="productinfo"><h2>'+esc(p.name)+'</h2><p>'+esc(p.description||'标准款')+'</p><div class="productmeta"><b>'+money(p.price_cents)+' <small>/ 份</small></b>'+button(p.kind==='gift'?'编辑组合':'编辑配方','edit-product',p.id)+'</div><p class="cloud-product-recipe">'+(p.kind==='gift'?'内含 '+p.components.length+' 种单品':'每批 '+p.batch_yield+' 份 · '+(p.whole_batch?'整批制作':'按比例制作'))+'<br>包装：'+esc(p.packaging||'未填写')+'</p><div class="cloud-product-archive">'+button(p.archived?'恢复在售':'归档商品','archive',p.id)+'</div></div></article>').join('')+(products.length?'':'<section class="card cardbody empty">还没有商品。先添加一款，再录入第一笔订单。</section>')+'</div>';}
  function ingredientRow(r={}){return `<div class="cloud-edit-row" data-row="recipe">${text('原料名称','ingredient',r.name||'','required maxlength="100"')}${text('每批克数','grams',r.grams??'','type="number" required min="0.001" step="0.001"')}${button('移除','remove-row')}</div>`;}
  function componentRow(c={}){return `<div class="cloud-edit-row" data-row="component"><label class="field">礼盒单品<select name="component" required>${products.filter(p=>p.kind==='standard'&&!p.archived).map(p=>`<option value="${p.id}" ${p.id===(c.component_id||c.product_id)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>${text('数量','componentQty',c.quantity??1,'type="number" required min="1" max="9999" step="1"')}${button('移除','remove-row')}</div>`;}
  function productForm(){
    const p=editor.row,advanced=plus();
    return pendingNotice()+`${p.id?'<section class="card cardbody">'+ctx.filePanel?.('product',p)+'</section>':''}<section class="card"><div class="cardhead"><h2>${p.id?'编辑商品':'新增商品'}</h2>${button('返回商品','back-products')}</div><form class="cardbody" data-commerce-form="product"><div class="formgrid">${text('商品名称','name',p.name||'','required maxlength="100"')}${text('售价（元）','price',((p.price_cents||0)/100).toFixed(2),'type="number" required min="0" max="1000000" step="0.01"')}${text('分类说明','description',p.description||'','maxlength="500"')}${text('包装名称','packaging',p.packaging||'','maxlength="100"')}<label class="field">商品类型<select name="kind" ${p.id||!advanced?'disabled':''}><option value="standard" ${p.kind!=='gift'?'selected':''}>标准商品</option><option value="gift" ${p.kind==='gift'?'selected':''}>组合礼盒</option></select><small>创建后类型保持不变。</small></label></div><div id="cloud-product-advanced">${advanced?advancedProduct(p):'<p class="cloud-auth-note">Free 可维护商品基础资料；配方、礼盒和批次设置需要 Plus。</p>'}</div><p class="cloud-error" data-commerce-error role="alert"></p><div class="actions"><button class="btn primary">保存商品</button>${button('取消','back-products')}</div></form></section>`;
  }
  function advancedProduct(p){return p.kind==='gift'?`<div class="sectionlabel">礼盒内含单品 ${button('添加单品','add-component')}</div><div id="cloud-components">${(p.components||[]).map(componentRow).join('')}</div>`:`<div class="formgrid">${text('每批产量','batch_yield',p.batch_yield||1,'type="number" required min="1" max="9999" step="1"')}<label class="field">制作方式<select name="whole_batch"><option value="true" ${p.whole_batch!==false?'selected':''}>整批制作</option><option value="false" ${p.whole_batch===false?'selected':''}>按比例制作</option></select></label></div><div class="sectionlabel">每批原料 ${button('添加原料','add-ingredient')}</div><div id="cloud-ingredients">${(p.recipe||[]).map(ingredientRow).join('')}</div><p class="cloud-auth-note">可以稍后补配方；缺少配方时不会虚构原料用量。</p>`;}
  function orderList(){return pendingNotice()+`<section class="card"><div class="cardhead"><h2>全部订单</h2>${button('导出 CSV','export-orders')}</div><form class="toolbar cloud-order-filter" data-commerce-form="filter">${text('客户称呼','search',search,'maxlength="100"')}${text('交付开始日期','deliveryStart',deliveryStart,'type="date"')}<span class="range-separator">至</span>${text('交付结束日期','deliveryEnd',deliveryEnd,'type="date"')}<button class="btn">筛选</button>${button('清空筛选','clear-filter')}</form><div class="tablewrap"><table><thead><tr><th>订单 / 客户<form data-commerce-form="sort"><select class="order-sort" name="orderSort" aria-label="订单排序"><option value="desc" ${orderSort==='desc'?'selected':''}>从新到旧</option><option value="asc" ${orderSort==='asc'?'selected':''}>从旧到新</option></select></form></th><th>商品明细</th><th>交付时间</th><th>金额 / 已收</th><th>状态</th><th>操作</th></tr></thead><tbody>${orders.map(o=>`<tr><td><strong>${esc(o.customer_name)}</strong><small>${esc(o.order_number)}</small></td><td>${sortedItems(o).map(i=>`${esc(i.product_name)} ×${i.quantity}`).join('<br>')}</td><td>${o.delivery_date} ${o.delivery_time.slice(0,5)}<small>${o.delivery_method==='pickup'?'到店自提':'配送'}</small></td><td>${money(o.total_cents)}<small>已收 ${money(o.paid_cents)}</small></td><td>${statusTag(o)}</td><td>${button('查看','detail',o.id)}</td></tr>`).join('')||'<tr><td colspan="6" class="empty">没有符合条件的订单</td></tr>'}</tbody></table></div><div class="cloud-pagination"><span>共 ${count} 笔 · 第 ${Math.floor(offset/25)+1} 页</span>${button('上一页','prev','',offset===0?'disabled':'')}${button('下一页','next','',offset+25>=count?'disabled':'')}</div></section>`;}
  function eligibleProducts(old){return products.filter(p=>!p.archived&&(!(!plus()&&p.kind==='gift'))||(old?.items||[]).some(i=>i.product_id===p.id));}
  function orderRow(i={},old=editor?.row){
    const choices=eligibleProducts(old),id=i.product_id||choices[0]?.id;
    return `<div class="cloud-edit-row" data-row="item"><label class="field">商品<select name="product_id" required>${choices.map(p=>`<option value="${p.id}" ${p.id===id?'selected':''}>${esc(p.name)}${p.archived?'（已归档）':''}</option>`).join('')}</select></label>${text('数量','quantity',i.quantity??1,'type="number" required min="1" max="9999" step="1"')}<span data-line-total></span>${button('移除','remove-row')}</div>`;
  }
  function orderForm(){const o=editor.row;return pendingNotice()+`<section class="card"><div class="cardhead"><h2>${o.id?'编辑订单':'新增订单'}</h2>${button('返回订单','back-orders')}</div><form class="cardbody" data-commerce-form="order"><div class="formgrid">${text('客户称呼','customer_name',o.customer_name||'','required maxlength="100"')}${text('联系电话（选填）','customer_phone',o.customer_phone||'','type="tel" maxlength="30"')}${text('制作日期','production_date',o.production_date||today(),'type="date" required')}${text('交付日期','delivery_date',o.delivery_date||today(),'type="date" required')}${text('交付时间','delivery_time',o.delivery_time?.slice(0,5)||'14:00','type="time" required')}<label class="field">交付方式<select name="delivery_method"><option value="pickup" ${o.delivery_method!=='delivery'?'selected':''}>到店自提</option><option value="delivery" ${o.delivery_method==='delivery'?'selected':''}>配送</option></select></label>${text('配送地址（配送时必填）','address',o.delivery_method==='delivery'?o.address||'':'','maxlength="500"')}</div><div class="sectionlabel">订单商品 ${button('添加商品','add-item')}</div><div id="cloud-order-items">${(o.items?.length?sortedItems(o):[{}]).map(i=>orderRow(i,o)).join('')}</div><div class="total"><span>预计金额</span><strong id="cloud-order-estimate"></strong></div><p class="cloud-auth-note">已有商品明细沿用下单时单价；新增明细按当前售价。最终金额以保存后的服务端结果为准。</p><div class="formgrid">${text('已收金额（元）','paid',((o.paid_cents||0)/100).toFixed(2),'type="number" required min="0" step="0.01"')}<label class="field">订单确认<select name="confirmed"><option value="false" ${!o.confirmed?'selected':''}>待确认</option><option value="true" ${o.confirmed?'selected':''}>已确认</option></select></label><label class="field full">特殊要求 / 备注<textarea name="note" rows="3" maxlength="2000">${esc(o.note||'')}</textarea></label></div>${o.stage>0?'<label class="checkline"><input type="checkbox" name="reopen" required>我确认修改后退回待包装，并重新核对实物与清单。</label>':''}<p class="cloud-auth-note">收款仅为手动记账，不会发起扣款或退款。</p><p class="cloud-error" data-commerce-error role="alert"></p><div class="actions"><button class="btn primary">${o.id?'保存修改':'创建订单'}</button>${button('取消','back-orders')}</div></form></section>`;}
  function orderDetail(){const o=detail;return pendingNotice()+`<section class="card"><div class="cardhead"><h2>${esc(o.customer_name)} ${statusTag(o)}</h2>${button('返回订单','back-orders')}</div><div class="cardbody"><p class="crumb">${esc(o.order_number)}</p><dl class="cloud-details"><div><dt>制作日期</dt><dd>${o.production_date}</dd></div><div><dt>交付时间</dt><dd>${o.delivery_date} ${o.delivery_time.slice(0,5)}</dd></div><div><dt>联系电话</dt><dd>${esc(o.customer_phone)||'未填写'}</dd></div><div><dt>${o.delivery_method==='pickup'?'自提地点':'配送地址'}</dt><dd>${esc(o.address)}</dd></div></dl><table class="cloud-detail-lines"><thead><tr><th>商品</th><th>数量</th><th>成交单价</th><th>小计</th></tr></thead><tbody>${sortedItems(o).map(i=>`<tr><td>${esc(i.product_name)}</td><td>${i.quantity}</td><td>${money(i.unit_price_cents)}</td><td>${money(i.unit_price_cents*i.quantity)}</td></tr>`).join('')}</tbody></table><div class="total"><span>订单金额</span><strong>${money(o.total_cents)}</strong></div><p class="cloud-auth-note">已收 ${money(o.paid_cents)} · 待收 ${money(Math.max(0,o.total_cents-o.paid_cents))}</p><h3>特殊要求</h3><p class="cloud-order-note">${esc(o.note)||'无'}</p><div class="actions cloud-order-actions">${!o.cancelled?`${button('编辑订单','edit-order',o.id)}${!o.confirmed?button('确认订单','confirm',o.id):o.stage===0?button('核对包装','pack',o.id):o.stage===1?button('确认交付','deliver',o.id):''}${button('登记收款','payment',o.id)}${button('取消订单','cancel',o.id)}`:''}</div><h3>操作记录</h3><ul class="cloud-events">${events.map(e=>`<li>${esc(new Date(e.created_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}))} · ${({created:'创建订单',updated:'修改订单',confirmed:'确认订单',packed:'完成包装核对',delivered:'确认交付',paid:'登记收款',cancelled:'取消订单'})[e.event_type]||'更新记录'}</li>`).join('')||'<li>暂无记录</li>'}</ul></div></section>`;}
  function actionForm(){const o=detail,a=editor.action,label={confirm:'确认订单',pack:'核对包装',deliver:'确认交付',payment:'登记收款',cancel:'取消订单'}[a];return pendingNotice()+`<section class="card"><div class="cardhead"><h2>${label}</h2>${button('返回详情','back-detail')}</div><form class="cardbody" data-commerce-form="status"><h3>${esc(o.customer_name)} · ${esc(o.order_number)}</h3><p class="cloud-auth-note">订单金额 ${money(o.total_cents)} · 已收 ${money(o.paid_cents)} · 待收 ${money(o.total_cents-o.paid_cents)}</p>${a==='payment'?text('累计已收金额（元）','paid',(o.paid_cents/100).toFixed(2),'type="number" min="0" step="0.01" required'):`<label class="checkline"><input name="ack" type="checkbox" required>${a==='pack'?'我已核对商品数量、包装及特殊要求。':a==='deliver'?'我确认商品已交付；此操作不会自动登记收齐款项。':a==='cancel'?'我确认取消订单，退款和实物处理由店铺另行核对。':'我确认接下这笔订单，计入制作需求。'}</label>`}${a==='deliver'&&o.paid_cents<o.total_cents?'<label class="checkline"><input name="unpaid" type="checkbox" required>仍有待收款，我确认在未收齐的情况下交付。</label>':''}${a==='payment'?'<label class="checkline"><input name="ack" type="checkbox" required>我已实际核对线下收款，本次操作仅更新记账。</label>':''}<p class="cloud-error" data-commerce-error role="alert"></p><button class="btn primary">${label}</button></form></section>`;}
  function deliveryList(){return pendingNotice()+'<section class="card"><form class="toolbar cloud-order-filter" data-commerce-form="filter">'+text('客户称呼','search',search,'maxlength="100"')+text('交付开始日期','deliveryStart',deliveryStart,'type="date"')+'<span class="range-separator">至</span>'+text('交付结束日期','deliveryEnd',deliveryEnd,'type="date"')+'<button class="btn">筛选</button>'+button('清空筛选','clear-filter')+'</form></section><div class="deliverygrid">'+orders.map(o=>'<article class="deliverycard"><div class="cloud-delivery-time">'+esc(o.delivery_date)+' · '+esc(o.delivery_time.slice(0,5))+' '+statusTag(o)+'</div><div class="name"><h2>'+esc(o.customer_name)+'</h2><span class="tag">'+(o.delivery_method==='pickup'?'自提':'配送')+'</span></div><small>'+esc(o.order_number)+'</small><div class="items">'+sortedItems(o).map(i=>esc(i.product_name)+' ×'+i.quantity).join('<br>')+'</div><div class="details">订单金额 '+money(o.total_cents)+'<br>待收 '+money(Math.max(0,o.total_cents-o.paid_cents))+'</div>'+button(o.cancelled||o.stage===2?'查看交付记录':o.confirmed?'核对包装与交付':'查看待确认订单','detail',o.id)+'</article>').join('')+(orders.length?'':'<section class="card cardbody empty">没有符合条件的订单。</section>')+'</div><div class="cloud-pagination"><span>共 '+count+' 笔 · 第 '+(Math.floor(offset/25)+1)+' 页</span>'+button('上一页','prev','',offset===0?'disabled':'')+button('下一页','next','',offset+25>=count?'disabled':'')+'</div>';}
  function view(p){if(p==='cloud-products')return editor?.type==='product'?productForm():productList();if(p==='cloud-orders'||p==='cloud-delivery')return editor?.type==='import'?importView():editor?.type==='status'?actionForm():editor?.type==='order'?orderForm():detail?orderDetail():p==='cloud-delivery'?deliveryList():orderList();return '';}
  function estimate(){
    const form=document.querySelector('[data-commerce-form="order"]');if(!form)return;
    let total=0;form.querySelectorAll('[data-row="item"]').forEach(row=>{
      const id=row.querySelector('select').value,qty=Number(row.querySelector('input').value);
      const old=editor.row.items?.find(i=>i.product_id===id),price=old?.unit_price_cents??catalogProduct(id)?.price_cents??0;
      const subtotal=price*(Number.isInteger(qty)&&qty>0?qty:0);total+=subtotal;
      row.querySelector('[data-line-total]').textContent=money(subtotal);
    });document.getElementById('cloud-order-estimate').textContent=money(total);
  }
  async function saved(fn,apply){
    const ticket=ctx.epoch(),value=await fn();if(ticket!==ctx.epoch())return;
    apply(value);ctx.message('已保存到云端。');
    try{
      const fresh=await api().workspace();if(ticket!==ctx.epoch())return;ctx.workspace().access=fresh.access;
      await hydrate();if(detail){const list=await api().orderEvents(shop(),detail.id);if(ticket===ctx.epoch())events=list;}
    }catch(e){if(ticket===ctx.epoch())ctx.message('操作已保存；列表重新读取未完成，请点击“重新读取”，不要重复创建。');}
  }
  async function showDetail(id){
    const ticket=ctx.epoch(),o=orders.find(o=>o.id===id)||(detail?.id===id?detail:null)||await api().order(shop(),id);
    if(ticket!==ctx.epoch())return;if(!o)throw {code:'42501'};
    const list=await api().orderEvents(shop(),o.id);if(ticket!==ctx.epoch())return;detail=o;editor=null;events=list;
  }
  function importView(){return pendingNotice()+`<section class="card"><div class="cardhead"><h2>导入订单</h2>${button('返回订单','back-orders')}</div><form class="cardbody" data-commerce-form="import"><p class="cloud-auth-note">使用 UTF-8 CSV。同一外部订单号合并为一笔待确认订单；重复导入相同编号和内容不会新增。每笔订单独立保存，发生错误时会显示已经处理的数量。</p>${button('下载 CSV 模板','template')}<label class="field">选择 CSV 文件<input type="file" name="csvFile" accept=".csv,text/csv" aria-label="上传订单 CSV"></label><div id="cloud-import-preview">${importRows.length?`已校验 ${importRows.length} 笔订单。`:''}</div><p class="cloud-error" data-commerce-error role="alert"></p><button class="btn primary" ${importRows.length?'':'disabled'}>开始导入</button></form></section>`;}
  async function click(target){
    const action=target.dataset.commerce,id=target.dataset.id;
    if(action==='remove-row'){target.closest('[data-row]').remove();estimate();return;}
    if(action==='add-ingredient'){document.getElementById('cloud-ingredients').insertAdjacentHTML('beforeend',ingredientRow());return;}
    if(action==='add-component'){document.getElementById('cloud-components').insertAdjacentHTML('beforeend',componentRow());return;}
    if(action==='add-item'){document.getElementById('cloud-order-items').insertAdjacentHTML('beforeend',orderRow());estimate();return;}
    if(action==='import-orders'){importRows=[];editor={type:'import'};detail=null;ctx.draw();return;}
    if(action==='template'){
      const product=products.find(p=>!p.archived);
      MerchantTransfer.download('小店有数订单导入模板.csv',MerchantTransfer.csv([
        ['外部订单号','客户','产品','数量','制作日期','交付日期','时间','交付方式','联系电话','配送地址','备注','已收金额'],
        ['IMPORT-001','测试顾客',product?.name||'请填写在售商品名',1,today(),today(),'14:00','自提','','','',0]
      ]),'text/csv;charset=utf-8');return;
    }
    if(action==='export-orders'){
      await ctx.run(async()=>{
        const list=await api().exportOrders(shop(),{startDate:deliveryStart,endDate:deliveryEnd,sort:orderSort,search});
        const rows=[['订单号','客户','联系电话','商品','数量','成交单价','商品小计','订单金额','已收金额','制作日期','交付日期','时间','交付方式','状态','备注']];
        for(const o of list)sortedItems(o).forEach((i,index)=>rows.push([o.order_number,o.customer_name,o.customer_phone,i.product_name,i.quantity,(i.unit_price_cents/100).toFixed(2),(i.unit_price_cents*i.quantity/100).toFixed(2),index?'':(o.total_cents/100).toFixed(2),index?'':(o.paid_cents/100).toFixed(2),o.production_date,o.delivery_date,o.delivery_time.slice(0,5),o.delivery_method==='pickup'?'自提':'配送',o.cancelled?'已取消':!o.confirmed?'待确认':o.stage===2?'已交付':o.stage===1?'待取货':'待包装',o.note]));
        MerchantTransfer.download('小店有数订单.csv',MerchantTransfer.csv(rows),'text/csv;charset=utf-8');ctx.message('已按当前筛选条件导出 '+list.length+' 笔订单。');
      });return;
    }
    if(action==='new-product'){editor={type:'product',row:{kind:'standard',recipe:[],components:[],batch_yield:1,whole_batch:true}};}
    else if(action==='edit-product'){editor={type:'product',row:structuredClone(catalogProduct(id))};}
    else if(action==='back-products'||action==='back-orders'){editor=null;detail=null;}
    else if(action==='new-order'){
      if(!eligibleProducts().length){ctx.message('请先新增一款可接单的在售商品。');ctx.draw();return;}
      editor={type:'order',row:{items:[],confirmed:false}};detail=null;
    }else if(action==='edit-order'){editor={type:'order',row:structuredClone(detail)};}
    else if(action==='back-detail'){editor=null;}
    else if(['confirm','pack','deliver','payment','cancel'].includes(action)){editor={type:'status',action};}
    else if(action==='archive'){
      const p=catalogProduct(id);await ctx.run(()=>saved(()=>api().saveProduct(shop(),{id:p.id,name:p.name,price_cents:p.price_cents,archived:!p.archived},p.version),v=>{products=products.map(p=>p.id===v.id?{...v,components:v.components.map(c=>({...c,component_id:c.product_id}))}:p);}));return;
    }else if(action==='detail'){await ctx.run(()=>showDetail(id));return;}
    else if(action==='retry'){await ctx.run(()=>saved(()=>api().retryPending(),()=>{editor=null;detail=null;}));return;}
    else if(['prev','next','clear-filter'].includes(action)){
      await ctx.run(()=>queryChange(action==='clear-filter'?{offset:0,deliveryStart:'',deliveryEnd:'',search:''}:{offset:Math.max(0,offset+(action==='next'?25:-25))}));return;
    }
    ctx.draw();estimate();
  }
  async function submit(form){
    const kind=form.dataset.commerceForm,data=new FormData(form),get=n=>String(data.get(n)||'').trim();
    const inline=form.querySelector('[data-commerce-error]');if(inline)inline.textContent='';
    try{
      if(kind==='import'){
        if(!importRows.length)return;
        await ctx.run(async()=>{
          let completed=0;
          try{for(const entry of importRows){await api().importOrder(shop(),entry.externalId,entry.order);completed++;}
            editor=null;detail=null;await hydrate();ctx.message('已处理 '+completed+' 笔待确认订单；相同导入编号不会重复新增。');
          }catch(e){ctx.message('已处理 '+completed+' 笔，其余尚未完成。请先确认待处理提交，再重新校验同一文件重试。');throw e;}
        });return;
      }
      if(kind==='filter'){const start=get('deliveryStart'),end=get('deliveryEnd');if(start&&end&&start>end){ctx.message('开始日期不能晚于结束日期');return;}await ctx.run(()=>queryChange({deliveryStart:start,deliveryEnd:end,search:get('search'),offset:0}));return;}
      if(kind==='product'){
        const old=editor.row,p={name:get('name'),description:get('description'),price_cents:MerchantCloud.moneyToCents(get('price')),packaging:get('packaging')};
        if(old.id)p.id=old.id;
        if(plus()){
          p.kind=old.id?old.kind:get('kind');
          if(p.kind==='gift')p.components=[...form.querySelectorAll('[data-row="component"]')].map(row=>({product_id:row.querySelector('select').value,quantity:Number(row.querySelector('input').value)}));
          else{p.batch_yield=Number(get('batch_yield'));p.whole_batch=get('whole_batch')==='true';p.recipe=[...form.querySelectorAll('[data-row="recipe"]')].map(row=>({name:row.querySelector('[name="ingredient"]').value.trim(),grams:Number(row.querySelector('[name="grams"]').value)}));}
        }
        editor.row={...old,...p};
        await ctx.run(()=>saved(()=>api().saveProduct(shop(),p,old.version??null),()=>{editor=null;}));
      }else if(kind==='order'){
        const old=editor.row,items=[...form.querySelectorAll('[data-row="item"]')].map(row=>({product_id:row.querySelector('select').value,quantity:Number(row.querySelector('input').value)}));
        if(!items.length)throw {code:'22023',message:'订单至少需要一款商品'};
        if(new Set(items.map(i=>i.product_id)).size!==items.length)throw {code:'22023',message:'同一商品请合并数量后提交'};
        if(get('production_date')>get('delivery_date'))throw {code:'22023',message:'制作日期不能晚于交付日期'};
        if(get('delivery_method')==='delivery'&&!get('address'))throw {code:'22023',message:'请填写配送地址'};
        const order={customer_name:get('customer_name'),customer_phone:get('customer_phone'),production_date:get('production_date'),delivery_date:get('delivery_date'),delivery_time:get('delivery_time'),delivery_method:get('delivery_method'),address:get('address'),note:get('note'),confirmed:get('confirmed')==='true',paid_cents:MerchantCloud.moneyToCents(get('paid')),items};
        if(old.id){order.id=old.id;if(old.stage>0)order.reopen_for_edit=data.has('reopen');}
        editor.row={...old,...order,items:items.map(i=>({...old.items?.find(item=>item.product_id===i.product_id),...i}))};
        await ctx.run(()=>saved(()=>api().saveOrder(shop(),order,old.version??null),v=>{detail={...v,items:v.items};editor=null;}));
      }else if(kind==='status'){
        const action=editor.action,serverAction=action==='payment'?'record_payment':action;
        const payload=action==='payment'?{paid_cents:MerchantCloud.moneyToCents(get('paid'))}:action==='deliver'?{acknowledge_unpaid:data.has('unpaid')}:{};
        await ctx.run(()=>saved(()=>api().changeStatus(shop(),detail,serverAction,payload),v=>{detail={...detail,...v};editor=null;}));
      }
    }catch(e){if(inline)inline.textContent=MerchantCloud.friendlyError(e);}
  }
  async function change(target){
    if(target.name==='orderSort'){await ctx.run(()=>queryChange({orderSort:target.value==='asc'?'asc':'desc',offset:0}));return;}
    if(target.name==='csvFile'){
      importRows=[];const file=target.files?.[0];
      const preview=document.getElementById('cloud-import-preview'),submit=target.closest('form').querySelector('button[type=submit],button.primary');
      if(submit)submit.disabled=true;
      try{if(!file||file.size>1048576)throw Error('请选择不超过 1MB 的 CSV 文件。');
        importRows=MerchantTransfer.parseImport(await file.text(),products,parseCSV);preview.textContent='校验通过：'+importRows.length+' 笔待确认订单。';if(submit)submit.disabled=false;
      }catch(e){preview.textContent=e.message;}
      return;
    }
    if(target.name==='kind'){
      const p={...editor.row,kind:target.value};document.getElementById('cloud-product-advanced').innerHTML=advancedProduct(p);
    }
    estimate();
  }
  return {reset,hydrate,view,click,submit,change,estimate,product:catalogProduct};
};
