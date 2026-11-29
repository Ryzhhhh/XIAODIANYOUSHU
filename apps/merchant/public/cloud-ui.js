/* First cloud preview: authentication + tenant/profile records. Demo state stays local. */
(() => {
  if(/(?:^|[?&])demo=1(?:&|$)/.test(location.search||''))return;
  const baseRender=render, config=window.MERCHANT_CLOUD_CONFIG||{};
  let service=null, workspace=null, commerce=null, planning=null, files=null, qa=null, initialized=false, busy=false, loading=false, message='',error='';
  let epoch=0, activeUser=null, initError='';
  const root=()=>document.getElementById('app');
  const isCloud=()=>page.startsWith('cloud-');
  const brand=()=>typeof mLogo==='function'?mLogo():uiBrand();
  const status=()=>`<p class="cloud-error" role="alert">${esc(error)}</p><p class="cloud-status" role="status">${esc(message)}</p>`;
  const exitButton=()=>'<button class="btn" type="button" data-cloud="logout">退出登录</button>';

  function clearData(preserveView=false){workspace=null;commerce?.reset(preserveView);planning?.reset(preserveView);files?.reset();qa?.reset();epoch++;message='';error='';closeModal();}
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
    try{await job();if(!['cloud-production','cloud-materials'].includes(page))planning?.reset(true);}
    catch(e){if(ticket===epoch)error=MerchantCloud.friendlyError(e);}
    finally{busy=false;if(isCloud())render();}
  }

  function loginView(){
    root().innerHTML=`<div class="auth cloud-auth"><div class="authart">${brand()}<h1>生意心里有数，<br>日常多点从容。</h1><p>给每一位认真经营的人，<br>一个有条不紊的工作空间。</p><img class="dashboard-art" src="assets/brand/dashboard-art.png" alt="花束、面包与咖啡"></div><form class="authform" data-cloud-form="login"><div class="eyebrow">WELCOME BACK</div><h1>登录商家后台</h1><p class="crumb">使用已开通的测试账号登录。</p><label class="field">邮箱<input name="email" type="email" required autocomplete="username" maxlength="254" placeholder="请输入账号邮箱" ${busy?'disabled':''}></label><label class="field">密码<input name="password" type="password" required autocomplete="current-password" placeholder="请输入密码" ${busy?'disabled':''}></label>${status()}${!service?`<p class="cloud-error" role="alert">${esc(initError||'尚未配置云端连接，请先完成项目配置。')}</p>`:''}<button class="btn primary" ${busy||!service?'disabled':''}>${busy?'正在登录…':'登录'}</button><p class="cloud-auth-note">自助注册和邮件找回密码暂未开放。登录状态仅保留在当前浏览器标签页。</p><button class="btn text" type="button" onclick="go('landing')">返回产品首页</button><button class="btn text" type="button" onclick="location.href='?demo=1#dashboard'">查看本机示例</button></form></div>`;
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
    root().innerHTML=`<main class="setup cloud-setup">${uiBrand()}<h1>先认识一下你的小店</h1><p class="cloud-intro">填写店铺资料，建立属于你的工作空间。</p><section class="card"><form class="cardbody" data-cloud-form="create"><div class="formgrid">${shopFields({contact_name:workspace.profile?.display_name||''},true)}</div>${status()}<div class="actions"><button class="btn primary">创建店铺</button>${exitButton()}</div><p class="cloud-auth-note">创建后开始 5 天 Plus 试用，到期不自动续费。</p></form></section></main>`;
  }
  function shell(content){
    const title=({'cloud-profile':'个人信息','cloud-settings':'店铺设置','cloud-products':'产品与配方','cloud-orders':'订单管理','cloud-production':'制作计划','cloud-materials':'备料清单','cloud-pricing':'会员方案'})[page]||'商家后台';
    const shop=workspace.shop,profile=workspace.profile;
    root().innerHTML=`<div class="cloud-shell"><header class="cloud-header">${brand()}<span class="tag warm">本地联调预览</span><div class="cloud-header-actions">${files?.avatar()||''}<span>${esc(profile?.display_name||shop.contact_name)}</span>${exitButton()}</div></header><div class="cloud-layout"><nav class="cloud-nav" aria-label="商家后台导航"><strong>${esc(shop.name)}</strong><small>${esc(shop.industry||'我的小店')}</small>${[['cloud-workspace','工作台'],['cloud-orders','订单管理'],['cloud-production','制作计划'],['cloud-materials','备料清单'],['cloud-products','产品与配方'],['cloud-settings','店铺设置'],['cloud-pricing','会员方案'],['cloud-profile','个人信息']].map(([p,label])=>`<button class="nav ${page===p?'active':''}" onclick="go('${p}')" ${page===p?'aria-current="page"':''}>${label}</button>`).join('')}</nav><main class="cloud-main">${heading(title,'属于你的小店资料，保存后可跨设备读取。',`<button class="btn" data-cloud="refresh">重新读取</button>`)}${status()}${content}<p class="footnote">小店有数 · 生意心里有数，日常多点从容。</p></main></div></div>`;
  }
  function overview(){
    const {shop,access}=workspace,plan={free:'Free 基础版',plus:'Plus 日常版',pro:'Pro 专业版'}[access?.tier]||'待读取';
    shell(`<div class="notice">已接入登录、店铺资料、商品与订单。制作、备料和文件上传均已接入，当前处于开发联调。</div><div class="cloud-stats"><section class="card cardbody"><p class="crumb">当前方案</p><h2>${plan}</h2><p class="crumb">${access?.trial_ends_at?`试用截止：${esc(new Date(access.trial_ends_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}))}`:''}</p></section><section class="card cardbody"><p class="crumb">在售商品</p><h2>${esc(access?.product_count??0)} / ${esc(access?.product_limit??0)}</h2></section><section class="card cardbody"><p class="crumb">本月新增订单</p><h2>${esc(access?.monthly_order_count??0)} / ${esc(access?.monthly_order_limit??0)}</h2></section></div><section class="card"><div class="cardhead"><h2>我的店铺</h2><button class="link" onclick="go('cloud-settings')">编辑资料</button></div><dl class="cardbody cloud-details"><div><dt>店铺名称</dt><dd>${esc(shop.name)}</dd></div><div><dt>店主称呼</dt><dd>${esc(shop.contact_name)}</dd></div><div><dt>自提地点</dt><dd>${esc(shop.pickup_location)}</dd></div><div><dt>经营类型</dt><dd>${esc(shop.industry)||'未填写'}</dd></div></dl></section>`);
  }
  function settingsView(){shell(`<section class="card cardbody"><h2>数据备份</h2><p class="cloud-auth-note">导出本店业务记录和文件路径；不包含账号密码或原始图片文件。</p><button class="btn" data-cloud="backup">导出业务备份 JSON</button></section>${files?'<section class="card cardbody cloud-file-grid">'+files.panel('logo',workspace.shop)+files.panel('document',workspace.shop)+'</section>':''}<section class="card"><div class="cardhead"><h2>店铺基本信息</h2></div><form class="cardbody" data-cloud-form="shop"><div class="formgrid">${shopFields(workspace.shop)}</div><div class="actions"><button class="btn primary">保存店铺资料</button></div></form></section>`);}
  function profileView(){
    const p=workspace.profile;
    if(!p){shell('<div class="notice">个人资料暂时无法读取，请重新读取。</div>');return;}
    shell(`${files?'<section class="card cardbody">'+files.panel('avatar',p)+'</section>':''}<section class="card"><div class="cardhead"><h2>我的资料</h2></div><form class="cardbody" data-cloud-form="profile"><div class="formgrid">${field('显示名称','display_name',p.display_name,{required:true,max:24})}${field('店内职务','title',p.title,{max:24})}${field('联系电话（选填）','phone',p.phone,{type:'tel',max:30})}${field('联系邮箱（选填）','contact_email',p.contact_email,{type:'email',max:254})}<label class="field full">个人简介<textarea name="bio" rows="3" maxlength="160">${esc(p.bio)}</textarea></label></div><p class="cloud-auth-note">联系邮箱用于店铺资料，不会更改登录账号。修改个人称呼也不会改动店铺联系人。</p><button class="btn primary">保存个人资料</button></form></section>`);
  }
  function membershipView(){
    const current=workspace.access?.tier||'free';
    shell(`<section class="card cardbody"><h2>当前方案：${esc(SHOP_PLANS.find(p=>p.id===current)?.name||current)}</h2><p class="cloud-auth-note">试用与额度由服务端管理，到期不自动扣费。订阅付款尚未开放，Pro 专业版即将推出。</p></section><div class="plans-grid">${SHOP_PLANS.map(p=>`<article class="plan-card ${p.id===current?'selected':''}"><h2>${p.name}</h2><div class="plan-price"><span>¥</span><strong>${p.price}</strong><small>/ 月</small></div><p>${p.note}</p><p class="cloud-auth-note">${p.quota}</p><ul>${p.features.map(t=>`<li>${icon('check')}<span>${t}</span></li>`).join('')}${p.planned.map(t=>`<li class="plan-feature-planned"><span class="planned-dot" aria-hidden="true"></span><span>${t}</span></li>`).join('')}</ul><button class="btn" disabled>${p.id===current?'当前方案':p.id==='pro'?'即将推出':'暂未开放切换'}</button></article>`).join('')}</div>`);
  }
  function lockForms(){root().querySelectorAll('form input,form textarea,form select,form button,[data-cloud="refresh"],[data-commerce],[data-production],[data-file-kind],.cloud-nav button,[data-cloud="logout"]').forEach(el=>{if(busy)el.disabled=true;});}
  function unlockForms(){root().querySelectorAll('form input,form textarea,form select,form button,[data-cloud="refresh"],[data-cloud="logout"]').forEach(el=>el.disabled=false);}
  function refreshStatus(){const el=root().querySelector('.cloud-error');if(el)el.textContent=error;const ok=root().querySelector('.cloud-status');if(ok)ok.textContent=message;}
  render=function(){
    if(config.mode==='cloud'){
      const routes={dashboard:'cloud-workspace',orders:'cloud-orders',products:'cloud-products',production:'cloud-production',materials:'cloud-materials',delivery:'cloud-orders',settings:'cloud-settings',profile:'cloud-profile',pricing:'cloud-pricing',login:'cloud-login',setup:'cloud-workspace',start:'cloud-login',trial:'cloud-workspace'};
      if(routes[page]){page=routes[page];location.hash=page;}
    }
    if(workspace&&page==='cloud-login'){page='cloud-workspace';location.hash=page;}
    if(!isCloud()){
      baseRender();
      if(page==='login')document.querySelector('.authform')?.insertAdjacentHTML('beforeend','<button type="button" class="btn" onclick="go(\'cloud-login\')">登录云端测试账号</button>');
      return;
    }
    document.body.dataset.page='cloud';
    if(!initialized){root().innerHTML='<main class="cloud-loading" role="status">正在检查登录状态…</main>';return;}
    if(!workspace){loginView();return;}
    if(!workspace.shop){setupView();lockForms();return;}
    if(['cloud-products','cloud-orders'].includes(page)&&commerce)shell(commerce.view(page));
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
    try{const data=await service.restore();if(ticket!==epoch)return;workspace=data;if(data?.shop)await Promise.all([commerce?.hydrate(data),files?.hydrate(data)]);}
    catch(e){if(ticket===epoch)error=MerchantCloud.friendlyError(e);}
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
      if(action==='login'){
        const password=fields.password;delete fields.password;
        form.elements.password.value='';
        workspace=await service.signIn(fields.email,password);
        if(workspace?.shop)await Promise.all([commerce?.hydrate(workspace),files?.hydrate(workspace)]);
        page='cloud-workspace';location.hash=page;
      }else{
        const ticket=epoch;
        if(action==='create'){
          const data=await service.createShop(fields);if(ticket!==epoch)return;workspace=data;await Promise.all([commerce?.hydrate(data),files?.hydrate(data)]);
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
    if(commerceAction&&['remove-row','add-ingredient','add-component'].includes(commerceAction.dataset.commerce)){const f=commerceAction.closest('[data-commerce-form="product"]');if(f)f.dataset.dirty='true';}
    if(commerceAction){if(!busy&&!loading)await commerce?.click(commerceAction);return;}
    const action=event.target.closest('[data-cloud]')?.dataset.cloud;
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
