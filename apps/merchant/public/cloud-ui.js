/* First cloud preview: authentication + tenant/profile records. Demo state stays local. */
(() => {
  if(/(?:^|[?&])demo=1(?:&|$)/.test(location.search||''))return;
  const baseRender=render, config=window.MERCHANT_CLOUD_CONFIG||{};
  let service=null, workspace=null, commerce=null, planning=null, files=null, qa=null, initialized=false, busy=false, loading=false, message='',error='';
  let epoch=0, activeUser=null, initError='';
  let dashboard=null,verificationEmail='',resendAvailableAt=0;
  const root=()=>document.getElementById('app');
  const isCloud=()=>page.startsWith('cloud-');
  const brand=()=>typeof mLogo==='function'?mLogo():uiBrand();
  const status=()=>`<p class="cloud-error" role="alert">${esc(error)}</p><p class="cloud-status" role="status">${esc(message)}</p>`;
  const exitButton=()=>'<button class="btn" type="button" data-cloud="logout">退出登录</button>';

  function clearData(preserveView=false){dashboard=null;workspace=null;commerce?.reset(preserveView);planning?.reset(preserveView);files?.reset();qa?.reset();epoch++;message='';error='';closeModal();}
  function newService(){
    return MerchantCloud.createMerchantService(config,{storage:sessionStorage,onSessionChange:({event,userId})=>{
      const changed=userId!==activeUser;activeUser=userId;
      // The SDK can emit SIGNED_IN while recovering a stored session, before
      // INITIAL_SESSION. That is initialization, not an account switch.
      if(!initialized||event==='INITIAL_SESSION')return;
      if(event==='SIGNED_OUT'||changed){clearData();if(initialized&&isCloud()&&(!busy||event==='SIGNED_OUT'))render();}
      if(event==='SIGNED_IN'&&changed&&initialized&&!busy&&isCloud())queueMicrotask(()=>refresh());
    }});
  }
  try{service=newService();}catch(e){initError=e.message;}
  commerce=window.createCloudCommerce?.({service:()=>service,workspace:()=>workspace,epoch:()=>epoch,
    filePanel:(kind,row)=>files?.panel(kind,row)||'',draw:()=>render(),message:text=>{message=text;error='';},run:runCommerce});
  planning=window.createCloudProduction?.({service:()=>service,workspace:()=>workspace,epoch:()=>epoch,
    message:text=>{message=text;error='';},run:runCommerce});
  files=window.createCloudFiles?.({service:()=>service,workspace:()=>workspace,epoch:()=>epoch,
    product:id=>commerce?.product(id),reloadProducts:()=>commerce?.hydrate(),
    message:text=>{message=text;error='';},error:text=>{error=text;refreshStatus();},run:runCommerce});
  qa=window.createCloudQA?.({service:()=>service,workspace:()=>workspace,epoch:()=>epoch,run:runCommerce});
  async function runCommerce(job){
    if(busy||loading)return;
    const ticket=epoch;busy=true;message='';error='';lockForms();refreshStatus();
    try{await job();if(workspace?.shop&&dashboard){try{await loadDashboard();}catch{dashboard=null;message='操作已完成，首页概览暂未刷新，请重新读取。';}};if(!['cloud-production','cloud-materials'].includes(page))planning?.reset(true);}
    catch(e){if(ticket===epoch){
      error=MerchantCloud.friendlyError(e);
      // Never send exception text, customer fields, URLs, request bodies or credentials.
      const shopId=workspace?.shop?.id,area=page.replace('cloud-','');
      if(shopId)service.reportError?.(shopId,area,e).catch(()=>{});
    }}
    finally{busy=false;if(isCloud())render();}
  }

  function loginView(){
    root().innerHTML=`<div class="auth cloud-auth"><div class="authart">${brand()}<h1>生意心里有数，<br>日常多点从容。</h1><p>给每一位认真经营的人，<br>一个有条不紊的工作空间。</p><img class="dashboard-art" src="assets/brand/dashboard-art.png" alt="花束、面包与咖啡"></div><form class="authform" data-cloud-form="login"><div class="eyebrow">WELCOME BACK</div><h1>登录商家后台</h1><p class="crumb">欢迎回来，继续照顾你的小店。</p><label class="field">用户名<input name="email" type="text" required autocomplete="username" maxlength="254" placeholder="输入用户名，原邮箱账号也可登录" ${busy?'disabled':''}></label><label class="field">密码<input name="password" type="password" required autocomplete="current-password" placeholder="请输入密码" ${busy?'disabled':''}></label>${status()}${!service?`<p class="cloud-error" role="alert">${esc(initError||'尚未配置云端连接，请先完成项目配置。')}</p>`:''}<button class="btn primary" ${busy||!service?'disabled':''}>${busy?'正在登录…':'登录'}</button><p class="cloud-auth-note">请妥善保存登录信息，密码找回将在后续开放。</p><button class="btn" type="button" onclick="go('cloud-register')">首次使用，注册账号</button><button class="btn text" type="button" onclick="go('cloud-verify')">验证注册邮箱 / 重新发送</button><button class="btn text" type="button" onclick="go('landing')">返回产品首页</button><button class="btn text" type="button" onclick="location.href='?demo=1#dashboard'">查看本机示例</button></form></div>`;
  }
  function verificationView(){
    root().innerHTML=`<div class="auth cloud-auth"><div class="authart">${brand()}<h1>确认邮箱，<br>安心开始经营。</h1><p>验证码仅用于确认邮箱归属，<br>请勿转发给他人。</p></div><form class="authform" data-cloud-form="verify"><div class="eyebrow">VERIFY YOUR EMAIL</div><h1>验证你的邮箱</h1><p class="crumb">输入邮件中的验证码。未验证前无法进入云端工作台。</p><label class="field">注册邮箱<input name="email" type="email" required maxlength="254" autocomplete="email" value="${esc(verificationEmail)}"></label><label class="field">验证码<input name="token" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="输入邮件中的数字验证码"></label>${status()}<button class="btn primary">验证并继续</button><button class="btn" name="intent" value="resend" ${Date.now()<resendAvailableAt?'disabled':''}>重新发送验证码</button><p class="cloud-auth-note">请同时检查垃圾邮件。重发后请使用最新验证码；每次发送至少间隔 60 秒。</p><button class="btn text" type="button" onclick="go('cloud-login')">返回登录</button></form></div>`;
  }
  function registerView(){
    root().innerHTML='<div class="auth cloud-auth"><div class="authart">'+brand()+'<h1>把热爱做成小店，<br>把日常安排妥当。</h1><p>从第一笔订单开始，<br>给认真经营的你，多一点从容。</p><img class="dashboard-art" src="assets/brand/dashboard-art.png" alt="花束、面包与咖啡"></div><form class="authform" data-cloud-form="register"><div class="eyebrow">START YOUR LITTLE SHOP</div><h1>创建你的小店账号</h1><p class="crumb">设置用户名、邮箱和密码，验证邮箱后建立店铺。</p><label class="field">用户名<input name="username" type="text" required minlength="3" maxlength="24" autocomplete="username" placeholder="3–24 位字母、数字、下划线或汉字"><small>英文字母不区分大小写，注册后暂不能修改用户名。</small></label><label class="field">邮箱<input name="email" type="email" required maxlength="254" autocomplete="email" placeholder="用于接收注册验证码"></label><label class="field">密码<input name="password" type="password" required minlength="10" maxlength="72" autocomplete="new-password" placeholder="10–72 位字母、数字或符号，须含字母和数字"></label><p class="cloud-auth-note">邮箱用于账号验证。请使用你可以正常收信的邮箱。</p>'+status()+'<button class="btn primary" '+(busy||!service?'disabled':'')+'>'+(busy?'正在创建…':'注册账号')+'</button><button class="btn" type="button" onclick="go(\'cloud-login\')">已有账号，返回登录</button><button class="btn text" type="button" onclick="go(\'landing\')">返回产品首页</button></form></div>';
  }
  function field(label,name,value='',{required=false,max=80,type='text',full=false}={}){
    return `<label class="field ${full?'full':''}">${label}<input name="${name}" type="${type}" maxlength="${max}" ${required?'required':''} value="${esc(value)}"></label>`;
  }
  function shopFields(shop={},creating=false){
    return field('店铺名称','name',shop.name,{required:true,max:80,full:true})+
      field('店主称呼','contact_name',shop.contact_name,{required:true,max:24})+
      (creating?'':field('联系电话（选填）','contact_phone',shop.contact_phone,{type:'tel',max:30}))+
      field('默认自提地点','pickup_location',shop.pickup_location,{required:true,max:500,full:true})+
      field('经营类型（选填）','industry',shop.industry,{max:40,full:true});
  }
  function setupView(){
    root().innerHTML=`<main class="setup cloud-setup">${uiBrand()}<h1>先认识一下你的小店</h1><p class="cloud-intro">填写店铺资料，建立属于你的工作空间。</p><section class="card"><form class="cardbody" data-cloud-form="create"><div class="formgrid">${shopFields({contact_name:workspace.profile?.display_name||workspace.user?.username||''},true)}</div>${status()}<div class="actions"><button class="btn primary">创建店铺</button>${exitButton()}</div><p class="cloud-auth-note">创建后开始 5 天 Plus 试用，到期不自动续费。</p></form></section></main>`;
  }
  const cloudDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const cloudMoney=n=>'¥'+(Number(n||0)/100).toFixed(2);
  const cloudStatus=o=>o.cancelled?['cancelled','已取消']:!o.confirmed?['confirmation','待确认']:o.stage===2?['complete','已交付']:o.stage===1?['pickup','待取货']:['packing','待包装'];
  const cloudTag=o=>{const [tone,label]=cloudStatus(o);return '<span class="tag status-tag status-tag--'+tone+'">'+label+'</span>';};
  function shell(content){
    const titles={'cloud-workspace':'工作台','cloud-profile':'个人信息','cloud-settings':'工作室设置','cloud-products':'产品与配方','cloud-orders':'订单管理','cloud-delivery':'包装与交付','cloud-production':'制作计划','cloud-materials':'备料清单','cloud-pricing':'价格方案'};
    const subtitles={'cloud-profile':'设置店内使用的头像和称呼，让协作更清楚。','cloud-settings':'照顾好工作室的小细节。','cloud-products':'让熟悉的手作，有一份准确的数字配方。','cloud-orders':'每一份订单，都值得被妥善记住。','cloud-delivery':'核对每一份用心，让交付更从容。','cloud-production':'按制作日期汇总，开工之前，心里有数。','cloud-materials':'跟着制作计划，准备刚刚好的原料与包装。','cloud-pricing':'按月选择，按照小店的经营需要升级。'};
    const title=titles[page]||'商家后台',shop=workspace.shop,profile=workspace.profile;
    const name=profile?.display_name||shop.contact_name,avatar=files?.avatar()||'<span class="avatar">'+esc(name.slice(0,1))+'</span>';
    const tier={free:'Free 基础版',plus:'Plus 日常版',pro:'Pro 专业版'}[workspace.access?.tier]||'Free 基础版';
    const remaining=workspace.access?.trial_ends_at?Math.max(0,Math.min(5,(new Date(workspace.access.trial_ends_at)-Date.now())/86400000)):0;
    const trial=remaining>0?tier+' · 5 天试用':tier;
    const nav=[['cloud-workspace','工作台','home'],['cloud-orders','订单管理','orders'],['cloud-production','制作计划','bake'],['cloud-materials','备料清单','box'],['cloud-delivery','包装与交付','truck'],['cloud-products','产品与配方','product'],['cloud-settings','工作室设置','settings']];
    let actions='<button class="btn" data-cloud="refresh">重新读取</button>';
    if(page==='cloud-products')actions+='<button class="btn primary" data-commerce="new-product">'+icon('plus')+'新增产品</button>';
    if(page==='cloud-orders')actions+='<button class="btn" data-commerce="import-orders">'+icon('upload')+'导入订单</button><button class="btn primary" data-commerce="new-order">'+icon('plus')+'新增订单</button>';
    const header=page==='cloud-workspace'?'':heading(title,subtitles[page]||'',actions);
    root().innerHTML='<div class="shell cloud-shell"><aside class="sidebar" aria-label="商家后台导航"><button class="shop cloud-shop" onclick="go(\'landing\')" aria-label="返回小店有数官网"><span class="store-logo">'+(files?.logo()||'<span>'+esc(shop.name.slice(0,1))+'</span>')+'</span><div><strong>'+esc(shop.name)+'</strong><small>'+esc(shop.industry||'我的小店')+'</small></div></button><div class="navlabel">工作空间</div>'+nav.map(([p,label,glyph])=>(p==='cloud-products'?'<div class="navlabel cloud-management-label">工作室管理</div>':'')+'<button class="nav '+(page===p?'active':'')+'" onclick="go(\''+p+'\')" '+(page===p?'aria-current="page"':'')+' title="'+label+'">'+icon(glyph)+'<span>'+label+'</span></button>').join('')+'<div class="sidebottom"><div class="trial"><b>给热爱，多一点从容</b>'+trial+'<div class="progress"><i style="width:'+Math.round(remaining/5*100)+'%"></i></div><button class="link" onclick="go(\'cloud-pricing\')">查看小店方案</button></div><button class="sidefoot '+(page==='cloud-profile'?'active':'')+'" onclick="go(\'cloud-profile\')" aria-label="个人信息">'+avatar+'<div class="side-profile-label"><strong>'+esc(name)+'</strong><small>'+esc(profile?.title||'工作室管理员')+'</small></div></button></div></aside><button class="menu-shade" aria-label="关闭导航" onclick="uiMenu(false)"></button><main class="main"><header class="topbar"><button class="menu-toggle iconbtn" aria-label="打开导航" aria-expanded="false" onclick="uiMenu(true)">'+icon('orders')+'</button><div class="crumb">工作空间 <span class="cloud-crumb-divider">/</span><b>'+title+'</b></div><div class="topright"><span class="crumb">'+new Date().toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'})+'</span><button class="profile-top-button" onclick="go(\'cloud-profile\')" aria-label="打开个人信息">'+avatar+'</button><button class="link cloud-logout" data-cloud="logout">退出登录</button></div></header><div class="content cloud-main">'+header+status()+content+'<p class="footnote">小店有数 · 生意心里有数，日常多点从容。</p></div></main></div>';
    const side=root().querySelector('.sidebar');if(side&&typeof matchMedia==='function'){const hidden=matchMedia('(max-width:900px)').matches;side.setAttribute('aria-hidden',String(hidden));side.inert=hidden;}
  }
  async function loadDashboard(){
    const ticket=epoch,day=cloudDay();
    const [summary,production]=await Promise.all([service.dashboard(workspace.shop.id,day),['plus','pro'].includes(workspace.access?.tier)?service.production(workspace.shop.id,day):Promise.resolve(null)]);
    if(ticket===epoch)dashboard={...summary,production:production?.preview||null,changed:production?.changed||false};
  }
  function overview(){
    if(!dashboard){shell('<section class="card cardbody"><p>正在整理今天的订单与制作任务…</p><button class="btn" data-cloud="dashboard">读取今日概览</button></section>');return;}
    const day=cloudDay(),valid=dashboard.today.filter(o=>!o.cancelled),confirmed=valid.filter(o=>o.confirmed),waiting=confirmed.filter(o=>o.stage<2),rows=dashboard.production?.rows||[],missing=dashboard.production?.missing_recipes||[];
    const badge=(title,value,unit,note)=>'<section class="stat"><div class="label">'+title+'</div><strong>'+value+'<em> '+unit+'</em></strong><p>'+note+'</p></section>';
    const openOrder=o=>'<button class="btn btn-xs-outline" data-commerce="detail" data-id="'+esc(o.id)+'">查看</button>';
    const recent='<section class="card"><div class="cardhead"><h2>最近订单</h2><button class="link" onclick="go(\'cloud-orders\')">查看全部订单</button></div><div class="tablewrap"><table><thead><tr><th>订单 / 客户</th><th>交付时间</th><th>金额</th><th>状态</th><th></th></tr></thead><tbody>'+dashboard.recent.map(o=>'<tr><td><strong>'+esc(o.customer_name)+'</strong><small>'+esc(o.order_number)+'</small></td><td>'+esc(o.delivery_date)+' '+esc(o.delivery_time.slice(0,5))+'<small>'+(o.delivery_method==='pickup'?'自提':'配送')+'</small></td><td>'+cloudMoney(o.total_cents)+'<small>已收 '+cloudMoney(o.paid_cents)+'</small></td><td>'+cloudTag(o)+'</td><td>'+openOrder(o)+'</td></tr>').join('')+(dashboard.recent.length?'':'<tr><td colspan="5" class="empty">还没有订单，先记下第一份预订吧。</td></tr>')+'</tbody></table></div></section>';
    const tasks='<section class="card"><div class="cardhead"><h2>需要留意</h2><span class="tag">'+(dashboard.pending+(missing.length?1:0))+' 项待办</span></div><div class="cardbody">'+(dashboard.pending?'<div class="todo"><div><p>'+dashboard.pending+' 笔订单尚未确认</p><small>确认后才会计入制作与备料清单。</small><button class="btn btn-xs-outline" onclick="go(\'cloud-orders\')">查看订单</button></div></div>':'')+(missing.length?'<div class="todo"><div><p>'+missing.length+' 款产品缺少配方</p><small>先补齐配方，才能准确计算用料。</small><button class="btn btn-xs-outline" onclick="go(\'cloud-products\')">管理产品与配方</button></div></div>':'')+'<div class="todo"><div><p>开工前，再核对一次</p><small>'+(dashboard.changed?'实时需求已变化，请核对制作单。':'生成制作单后有订单变化，系统会提醒差异。')+'</small><button class="btn btn-xs-outline" onclick="go(\'cloud-production\')">查看制作计划</button></div></div></div></section>';
    const upcoming='<section class="card"><div class="cardhead"><h2>接下来交付</h2><button class="link" onclick="go(\'cloud-delivery\')">全部</button></div><div class="cardbody">'+waiting.sort((a,b)=>a.delivery_time.localeCompare(b.delivery_time)).slice(0,4).map(o=>'<div class="deliverymini"><span class="time">'+o.delivery_time.slice(0,5)+'</span><span class="dotline"></span><div><p>'+esc(o.customer_name)+'</p><small>'+(o.delivery_method==='pickup'?'自提':'配送')+' · '+o.items.reduce((n,i)=>n+i.quantity,0)+' 份</small></div><span class="mlauto">'+openOrder(o)+'</span></div>').join('')+(waiting.length?'':'<p class="crumb">今天暂无待交付订单。</p>')+'</div></section>';
    shell(heading('早上好，'+(workspace.profile?.display_name||workspace.shop.contact_name)+' ☀','新鲜的一天，从有序的准备开始。','<button class="btn" data-commerce="import-orders">'+icon('upload')+'导入订单</button><button class="btn primary" data-commerce="new-order">'+icon('plus')+'新增订单</button>')+'<section class="hero"><div><h2>生意心里有数，日常多点从容</h2><p>今天有 '+waiting.length+' 笔订单等待交付。<br>制作、备料、包装，一张清单，心里有数。</p><button class="btn primary" onclick="go(\'cloud-production\')">查看今日制作计划</button></div><img class="dashboard-art" src="assets/brand/dashboard-art.png" alt="花束、面包与咖啡"></section><div class="stats">'+badge('今日交付订单',valid.length,'笔',confirmed.filter(o=>o.stage===2).length+' 笔已交付，其余有序准备中')+badge('今日制作数量',dashboard.production?.totals?.demand??'—','枚 / 份',rows.length+' 款产品，按已确认订单汇总')+badge('待包装订单',confirmed.filter(o=>o.stage===0).length,'笔','先核对包装，再交到客人手里')+badge('今日待收款',cloudMoney(valid.reduce((n,o)=>n+Math.max(0,o.total_cents-o.paid_cents),0)),'','商家手动记账')+'</div><div class="grid"><div><section class="card"><div class="cardhead"><h2>制作概览 <small>'+day.slice(5).replace('-',' 月 ')+' 日</small></h2><button class="link" onclick="go(\'cloud-production\')">查看完整制作计划</button></div><div class="tablewrap"><table><thead><tr><th>产品</th><th>订单需求</th><th>计划产量</th><th>配方状态</th></tr></thead><tbody>'+rows.map(r=>'<tr><td><strong>'+esc(r.name)+'</strong></td><td><span class="quantity">'+r.need+'</span> 份</td><td>'+r.made+'<div class="bar"><i style="width:'+Math.min(100,r.need/Math.max(1,r.made)*100)+'%"></i></div></td><td><span class="tag '+(r.recipe_missing?'red':'green')+'">'+(r.recipe_missing?'待补充配方':'已配置')+'</span></td></tr>').join('')+(rows.length?'':'<tr><td colspan="4" class="empty">'+(workspace.access?.tier==='free'?'当前为 Free 基础版，可在价格方案中了解制作与备料功能。':'今天还没有制作任务，确认订单后会显示在这里。')+'</td></tr>')+'</tbody></table></div></section>'+recent+'</div><div class="rightcol">'+tasks+upcoming+'</div></div>');
  }
  function settingsView(){shell('<div class="settinggrid"><section class="card"><div class="cardhead"><h2>基本信息</h2></div><form class="cardbody" data-cloud-form="shop"><div class="formgrid">'+shopFields(workspace.shop)+'</div><div class="actions"><button class="btn primary">保存设置</button></div></form></section><div><section class="card"><div class="cardhead"><h2>店铺标志与资料</h2></div><div class="cardbody cloud-file-grid">'+(files?files.panel('logo',workspace.shop)+files.panel('document',workspace.shop):'')+'</div></section><section class="card"><div class="cardhead"><h2>数据备份</h2></div><div class="cardbody"><p class="cloud-auth-note">导出本店业务记录和文件路径，便于留存。不包含账号密码或原始图片文件。</p><button class="btn" data-cloud="backup">导出业务备份 JSON</button></div></section></div></div>');}
  function profileView(){
    const p=workspace.profile;if(!p){shell('<div class="notice">个人资料暂时无法读取，请重新读取。</div>');return;}
    shell('<div class="settinggrid"><section class="card cloud-profile-edit"><div class="cardhead"><h2>我的资料</h2></div><div class="cardbody">'+(files?files.panel('avatar',p):'')+'<form data-cloud-form="profile"><div class="formgrid">'+field('显示名称','display_name',p.display_name,{required:true,max:24})+field('店内职务','title',p.title,{max:24})+field('联系电话（选填）','phone',p.phone,{type:'tel',max:30})+field('联系邮箱（选填）','contact_email',p.contact_email,{type:'email',max:254})+'<label class="field full">个人简介<textarea name="bio" rows="3" maxlength="160">'+esc(p.bio)+'</textarea><small>最多 160 字</small></label></div><div class="actions"><button class="btn primary">保存个人信息</button><button class="btn" type="button" data-cloud="refresh">取消修改</button></div></form></div></section><div><section class="card"><div class="cardhead"><h2>显示预览</h2></div><div class="cardbody cloud-profile-preview">'+(files?.avatar()||'<span class="avatar">'+esc(p.display_name.slice(0,1))+'</span>')+'<h3>'+esc(p.display_name)+'</h3><p>'+esc(workspace.shop.name)+'</p><span class="tag">'+esc(p.title||'工作室管理员')+'</span></div></section><section class="card"><div class="cardhead"><h2>资料如何使用</h2></div><div class="cardbody"><p class="cloud-auth-note">头像和显示名称会用于侧栏与顶部的个人入口。</p><p class="cloud-auth-note">个人资料与工作室信息分别维护；修改个人称呼不会更改店铺对外联系人。联系邮箱不会更改登录账号。</p><button class="link" onclick="go(\'cloud-settings\')">管理工作室信息</button></div></section></div></div>');
  }
  function membershipView(){
    const current=workspace.access?.tier||'free';
    shell(`<section class="card cardbody"><h2>当前方案：${esc(SHOP_PLANS.find(p=>p.id===current)?.name||current)}</h2><p class="cloud-auth-note">试用与额度由服务端管理，到期不自动扣费。订阅付款尚未开放，Pro 专业版即将推出。</p></section><div class="plans-grid">${SHOP_PLANS.map(p=>`<article class="plan-card ${p.id===current?'selected':''}"><h2>${p.name}</h2><div class="plan-price"><span>¥</span><strong>${p.price}</strong><small>/ 月</small></div><p>${p.note}</p><p class="cloud-auth-note">${p.quota}</p><ul>${p.features.map(t=>`<li>${icon('check')}<span>${t}</span></li>`).join('')}${p.planned.map(t=>`<li class="plan-feature-planned"><span class="planned-dot" aria-hidden="true"></span><span>${t}</span></li>`).join('')}</ul><button class="btn" disabled>${p.id===current?'当前方案':p.id==='pro'?'即将推出':'暂未开放切换'}</button></article>`).join('')}</div>`);
  }
  function lockForms(){root().querySelectorAll('form input,form textarea,form select,form button,[data-cloud="refresh"],[data-commerce],[data-production],[data-file-kind],.sidebar button,[data-cloud="logout"]').forEach(el=>{if(busy)el.disabled=true;});}
  function unlockForms(){root().querySelectorAll('form input,form textarea,form select,form button,[data-cloud="refresh"],[data-cloud="logout"]').forEach(el=>el.disabled=false);}
  function refreshStatus(){const el=root().querySelector('.cloud-error');if(el)el.textContent=error;const ok=root().querySelector('.cloud-status');if(ok)ok.textContent=message;}
  render=function(){
    if(config.mode==='cloud'){
      const routes={dashboard:'cloud-workspace',orders:'cloud-orders',products:'cloud-products',production:'cloud-production',materials:'cloud-materials',delivery:'cloud-delivery',settings:'cloud-settings',profile:'cloud-profile',pricing:'cloud-pricing',login:'cloud-login',setup:'cloud-workspace',start:'cloud-register',trial:'cloud-workspace'};
      if(routes[page]){page=routes[page];location.hash=page;}
    }
    if(workspace&&['cloud-login','cloud-register','cloud-verify'].includes(page)){page='cloud-workspace';location.hash=page;}
    if(!isCloud()){
      baseRender();
      if(page==='login')document.querySelector('.authform')?.insertAdjacentHTML('beforeend','<button type="button" class="btn" onclick="go(\'cloud-login\')">登录云端测试账号</button>');
      return;
    }
    document.body.dataset.page='cloud';
    if(!initialized){root().innerHTML='<main class="cloud-loading" role="status">正在检查登录状态…</main>';return;}
    if(!workspace){if(page==='cloud-register')registerView();else if(page==='cloud-verify')verificationView();else loginView();lockForms();return;}
    if(!workspace.shop){setupView();lockForms();return;}
    if(['cloud-products','cloud-orders','cloud-delivery'].includes(page)&&commerce)shell(commerce.view(page));
    else if(['cloud-production','cloud-materials'].includes(page)&&planning)shell(planning.view(page));
    else if(page==='cloud-qa'&&qa)shell(qa.view());
    else if(page==='cloud-pricing')membershipView();
    else if(page==='cloud-profile')profileView();else if(page==='cloud-settings')settingsView();else overview();
    commerce?.estimate();
    lockForms();
  };
  async function refresh(){
    if(!service||busy||loading)return;
    loading=true;clearData(true);const ticket=epoch;
    if(isCloud())root().innerHTML='<main class="cloud-loading" role="status">正在读取店铺资料…</main>';
    try{const data=await service.restore();if(ticket!==epoch)return;workspace=data;if(data?.shop)await Promise.all([commerce?.hydrate(data),files?.hydrate(data),loadDashboard()]);}
    catch(e){if(ticket===epoch){
      error=MerchantCloud.friendlyError(e);
      // Never send exception text, customer fields, URLs, request bodies or credentials.
      const shopId=workspace?.shop?.id,area=page.replace('cloud-','');
      if(shopId)service.reportError?.(shopId,area,e).catch(()=>{});
    }}
    finally{loading=false;initialized=true;if(isCloud())render();}
  }
  root().addEventListener('submit',async event=>{
    const qaForm=event.target.closest('[data-qa-form]');if(qaForm){event.preventDefault();if(!busy)await qa?.submit(qaForm);return;}
    const productionForm=event.target.closest('[data-production-form]');
    if(productionForm){event.preventDefault();if(!busy&&!loading)await planning?.submit(productionForm);return;}
    const commerceForm=event.target.closest('[data-commerce-form]');
    if(commerceForm){event.preventDefault();if(!busy&&!loading)await commerce?.submit(commerceForm);return;}
    const form=event.target.closest('[data-cloud-form]');if(!form)return;
    event.preventDefault();if(busy||!service)return;
    const action=form.dataset.cloudForm,fields=Object.fromEntries(new FormData(form));
    busy=true;message='';error='';lockForms();refreshStatus();
    try{
      if(action==='register'){
        const password=fields.password;delete fields.password;form.elements.password.value='';
        const registered=await service.register(fields.username,password,fields.email);
        verificationEmail=registered.email;resendAvailableAt=registered.delivered?Date.now()+60000:0;
        page='cloud-verify';location.hash=page;
        message=registered.delivered?'验证码已发送，请检查邮箱并完成验证。':'账号已创建，验证邮件暂未发送成功，请在此重试。';
      }else if(action==='verify'){
        verificationEmail=String(fields.email||'').trim();
        if(event.submitter?.value==='resend'){
          if(Date.now()<resendAvailableAt)throw {code:'over_request_rate_limit'};
          await service.resendVerification(verificationEmail);resendAvailableAt=Date.now()+60000;
          message='如果该邮箱有待验证的注册账号，验证码会发送到邮箱，请使用最新验证码。';
          setTimeout(()=>{if(page==='cloud-verify'&&!busy)render();},60000);
        }else{
          workspace=await service.verifyEmail(verificationEmail,fields.token);
          verificationEmail='';page='cloud-workspace';location.hash=page;message='邮箱已验证，接下来填写店铺资料。';
        }
      }else if(action==='login'){
        const password=fields.password;delete fields.password;
        form.elements.password.value='';
        workspace=await service.signIn(fields.email,password);
        if(workspace?.shop)await Promise.all([commerce?.hydrate(workspace),files?.hydrate(workspace),loadDashboard()]);
        page='cloud-workspace';location.hash=page;
      }else{
        const ticket=epoch;
        if(action==='create'){
          const data=await service.createShop(fields);if(ticket!==epoch)return;workspace=data;await Promise.all([commerce?.hydrate(data),files?.hydrate(data),loadDashboard()]);
        }else if(action==='shop'){
          const data=await service.saveShop(workspace.shop,fields);if(ticket!==epoch)return;workspace.shop=data;
        }else if(action==='profile'){
          const data=await service.saveProfile(workspace.profile,fields);if(ticket!==epoch)return;workspace.profile=data;
        }
        message='已保存到云端。';
      }
      busy=false;render();
    }catch(e){error=MerchantCloud.friendlyError(e);}
    finally{busy=false;unlockForms();refreshStatus();}
  });
  root().addEventListener('click',async event=>{
    const productionAction=event.target.closest('[data-production]');
    if(productionAction){if(!busy&&!loading)await planning?.click(productionAction);return;}
    const commerceAction=event.target.closest('[data-commerce]');
    if(commerceAction&&!['cloud-products','cloud-orders','cloud-delivery'].includes(page)){page='cloud-orders';location.hash=page;}

    if(commerceAction&&['remove-row','add-ingredient','add-component'].includes(commerceAction.dataset.commerce)){const f=commerceAction.closest('[data-commerce-form="product"]');if(f)f.dataset.dirty='true';}
    if(commerceAction){if(!busy&&!loading)await commerce?.click(commerceAction);return;}
    const action=event.target.closest('[data-cloud]')?.dataset.cloud;
    if(action==='dashboard')await runCommerce(loadDashboard);
    if(action==='backup')await runCommerce(async()=>{const data=await service.backup();MerchantTransfer.download('小店有数业务备份.json',JSON.stringify(data,null,2),'application/json');message='业务备份已生成，不含密码和原始图片文件。';});
    if(action==='refresh')await refresh();
    if(action==='logout'){
      if(busy)return;
      busy=true;clearData();page='cloud-login';location.hash=page;render();
      try{await service.signOut();}
      catch(e){error=MerchantCloud.friendlyError(e);}
      finally{service.dispose();service=newService();busy=false;render();}
    }
  });
  root().addEventListener('change',async event=>{if(event.target.matches('[data-file-kind]')){if(!busy)await files?.change(event.target);return;}const productForm=event.target.closest('[data-commerce-form="product"]');if(productForm)productForm.dataset.dirty='true';if(!busy&&event.target.closest('[data-commerce-form]'))commerce?.change(event.target);});
  root().addEventListener('input',event=>{const productForm=event.target.closest('[data-commerce-form="product"]');if(productForm)productForm.dataset.dirty='true';if(!busy&&event.target.closest('[data-commerce-form="order"]'))commerce?.estimate();});
  // No automatic copying of maixu-v1 demo data or local image data into the database.
  initialized=!service;
  render();
  if(service)refresh();
})();
