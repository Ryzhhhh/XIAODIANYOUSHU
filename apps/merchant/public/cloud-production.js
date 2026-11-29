window.createCloudProduction=function(ctx){
  let day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let materialKind='ingredient';
  let production=null,plans=[],materials=null,selected='',loaded=false,failed=false;
  const api=()=>ctx.service(),sid=()=>ctx.workspace().shop.id;
  const advanced=()=>['plus','pro'].includes(ctx.workspace().access?.tier);
  function reset(preserveView=false){production=null;plans=[];materials=null;if(!preserveView){materialKind='ingredient';selected='';day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}loaded=false;failed=false;}
  async function load(){
    const ticket=ctx.epoch();failed=false;
    try{
      const [p,history]=await Promise.all([advanced()?api().production(sid(),day):null,api().plans(sid(),day)]);
      if(ticket!==ctx.epoch())return;
      if(selected&&!history.some(p=>p.id===selected))selected='';
      if(!advanced()&&!selected)selected=history[0]?.id||'';
      const m=advanced()||selected?await api().materials(sid(),day,selected||null):null;
      if(ticket!==ctx.epoch())return;
      production=p;plans=history;materials=m;loaded=true;
    }catch(e){if(ticket===ctx.epoch()){failed=true;loaded=false;}throw e;}
  }
  const button=(label,action,extra='')=>`<button type="button" class="btn" data-production="${action}" ${extra}>${label}</button>`;
  const pending=()=>api().pendingLocal()?`<div class="notice">上次提交结果尚未确认。${button('确认上次提交结果','retry')}</div>`:'';
  function toolbar(){return `<div class="cloud-print-label"><h2>${esc(ctx.workspace().shop.name)} · ${day} · ${selected?'制作单 v'+plans.find(p=>p.id===selected)?.revision:'实时清单'}</h2></div><form class="toolbar cloud-plan-toolbar" data-production-form="date"><label class="field">制作日期<input name="day" type="date" required value="${day}"></label><label class="field">查看版本<select name="plan"><option value="" ${selected?'':'selected'} ${advanced()?'':'disabled'}>实时需求</option>${plans.map(p=>`<option value="${p.id}" ${selected===p.id?'selected':''}>制作单 v${p.revision} · ${esc(new Date(p.created_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}))}</option>`).join('')}</select></label><button class="btn">读取清单</button>${button('打印当前清单','print')}</form>`;}
  function snapshot(){return selected?plans.find(p=>p.id===selected)?.snapshot:production?.preview;}
  function notes(data){return '<section class="card"><div class="cardhead"><h2>制作备注与特殊要求</h2></div><div class="cardbody">'+data.orders.filter(o=>o.note).map(o=>'<article class="cloud-plan-note"><div><strong>'+esc(o.customer_name)+' · '+esc(o.order_number)+'</strong><p>'+esc(o.note)+'</p><small>'+o.delivery_date+' '+o.delivery_time.slice(0,5)+' · '+(o.delivery_method==='pickup'?'自提':'配送')+'</small></div><button class="btn btn-xs-outline" data-commerce="detail" data-id="'+esc(o.order_id)+'">查看</button></article>').join('')+(data.orders.some(o=>o.note)?'':'<p class="crumb">暂无特殊要求</p>')+'</div></section>';}
  function view(page){
    if(!loaded){if(!failed)queueMicrotask(()=>ctx.run(load));return `<section class="card cardbody"><p>${failed?'清单读取失败，请重新读取。':'正在读取制作与备料清单…'}</p>${failed?button('重新读取清单','reload'):''}</section>`;}
    const data=snapshot();
    if(!data)return toolbar()+'<div class="notice">当前没有可查看的制作单。实时制作和备料需要 Plus，已有制作单仍可查看。</div>';
    const warnings=(data.missing_recipes||[]).length?`<div class="notice cloud-material-warning"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5m0 3v1"/></svg><span>${esc(data.missing_recipes.map(p=>p.name).join('、'))}缺少配方，原料统计尚不完整。</span><button class="btn btn-xs-outline" onclick="go('cloud-products')">去配置</button></div>`:'';
    const changed=production?.changed?`<div class="notice">订单、配方或计划产量发生变化，最新制作单已与实时需求不同，请核对并生成新版本。</div>`:'';
    const planChanged=selected&&materials?.plan_changed?'<div class="notice">当前查看历史制作单；实时需求已变化，本页仍展示所选版本。</div>':'';
    if(page==='cloud-production')return pending()+toolbar()+changed+planChanged+warnings+`<div class="cloud-section-actions"><p class="crumb">${selected?'历史制作单，内容保留生成时快照。':'按已确认且未取消订单汇总；礼盒按成交组合展开。'}</p>${!selected&&advanced()?button('生成制作单新版本','generate'):''}</div><section class="card"><div class="tablewrap"><table><thead><tr><th>商品</th><th>订单需求</th><th>批次 / 方式</th><th>计划产量</th><th>批次数</th><th>预计多出</th><th>来源订单</th></tr></thead><tbody>${data.rows.map((r,i)=>`<tr><td><strong>${esc(r.name)}</strong>${r.recipe_missing?'<small>缺少配方</small>':''}</td><td>${r.need} 份</td><td>每批 ${r.batch_yield} 份<small>${r.whole_batch?'整批制作':'按比例制作'}</small></td><td>${!selected&&advanced()?`<form class="cloud-quantity-form" data-production-form="quantity" data-index="${i}"><input name="quantity" aria-label="${esc(r.name)}计划产量" type="number" min="${r.whole_batch?0:r.need}" max="100000000" step="${r.whole_batch?r.batch_yield:1}" value="${r.made}" required><button class="btn btn-xs-outline">保存产量</button></form>`:r.made+' 份'}${r.adjustment_normalized?'<small>需求变化，旧产量已向上调整，请核对。</small>':''}</td><td>${r.batches} 批</td><td>${r.surplus} 份</td><td>${r.sources.map(s=>`${esc(s.customer_name)} ×${s.quantity}`).join('<br>')}</td></tr>`).join('')||'<tr><td colspan="7" class="empty">当天没有制作任务</td></tr>'}</tbody></table></div><div class="summaryline">${data.totals.order_count} 笔订单 · 需求 ${data.totals.demand} 份 · 计划 ${data.totals.production} 份</div></section>`+notes(data);
    return pending()+toolbar()+planChanged+warnings+`<section class="card"><div class="tabs"><button data-production="ingredient" class="${materialKind==='ingredient'?'active':''}">原料用量</button><button data-production="packaging" class="${materialKind==='packaging'?'active':''}">包装材料</button></div><div class="tablewrap"><table><thead><tr><th>物料</th><th>预计用量</th><th>可用量与核对</th><th>建议补充</th></tr></thead><tbody>${(materials?.rows||[]).map((r,i)=>({r,i})).filter(({r})=>r.kind===materialKind).map(({r,i})=>`<tr><td><strong>${esc(r.name)}</strong><small>${r.kind==='ingredient'?'原料':'包装'}</small></td><td>${r.required_quantity} ${r.unit}</td><td>${advanced()?`<form class="cloud-material-form" data-production-form="material" data-index="${i}"><input aria-label="${esc(r.name)}可用量" name="available" type="number" min="0" max="99999999999.999" step="${r.kind==='packaging'?'1':'0.001'}" required value="${r.available_quantity}"><label class="checkline"><input name="ready" type="checkbox" ${r.ready?'checked':''}>已准备</label><button class="btn btn-xs-outline">保存核对</button></form>`:`${r.available_quantity} ${r.unit} · ${r.ready?'已准备':'未准备'}`}${r.needs_recheck?'<small class="cloud-error">需求已变化，请重新核对。</small>':''}</td><td>${r.suggested_quantity} ${r.unit}</td></tr>`).join('')||'<tr><td colspan="4" class="empty">暂无需要准备的物料</td></tr>'}</tbody></table></div></section><p class="cloud-auth-note">可用量由你手动盘点，不是自动库存。原料按计划产量计算，包装按售出数量计算；建议补充量最低为 0。</p>`;
  }
  async function write(fn){
    const ticket=ctx.epoch();await fn();if(ticket!==ctx.epoch())return;ctx.message('已保存到云端。');
    try{await load();}catch(e){ctx.message('已保存；重新读取未完成，请重试读取，不要重复生成制作单。');}
  }
  async function click(target){
    const action=target.dataset.production;
    if(['ingredient','packaging'].includes(action)){materialKind=action;await ctx.run(async()=>{});return;}
    if(action==='print'){window.print();return;}
    if(action==='reload')await ctx.run(load);
    if(action==='retry')await ctx.run(()=>write(()=>api().retryPending()));
    if(action==='generate')await ctx.run(()=>write(()=>api().generatePlan(sid(),day,production)));
  }
  async function submit(form){
    const data=new FormData(form),kind=form.dataset.productionForm;
    if(kind==='date'){
      const next=String(data.get('day')),plan=String(data.get('plan')||'');
      await ctx.run(async()=>{const old=[day,selected];day=next;selected=plan;try{await load();}catch(e){[day,selected]=old;throw e;}});
    }else if(kind==='quantity'){
      const row=production.preview.rows[Number(form.dataset.index)],adjustment=production.adjustments.find(a=>a.product_id===row.product_id);
      await ctx.run(()=>write(()=>api().setQuantity(sid(),day,row,Number(data.get('quantity')),adjustment?.version??null)));
    }else if(kind==='material'){
      const row=materials.rows[Number(form.dataset.index)];
      await ctx.run(()=>write(()=>api().saveMaterial(sid(),day,row,Number(data.get('available')),data.has('ready'),materials.fingerprint,selected||null)));
    }
  }
  return {reset,load,view,click,submit};
};
