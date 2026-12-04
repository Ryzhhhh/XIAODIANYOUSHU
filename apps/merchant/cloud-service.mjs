import {normalizeUsername,usernameEmail,validateRegistrationPassword,normalizeRegistrationEmail} from '../../supabase/functions/merchant-register/identity.mjs';
import {createClient} from '@supabase/supabase-js';

// Only a publishable key belongs in a browser. Never accept service_role/secret keys.
export function validateConfig(config={}) {
  const url=String(config.url||'').trim(), key=String(config.publishableKey||'').trim();
  if(!url&&!key)return null;
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
    throw new Error('连接配置无效，请使用 Supabase 项目地址和 Publishable key。');
  return {url:url.replace(/\/$/,''),publishableKey:key};
}

export function friendlyError(error) {
  const code=error?.code, status=error?.status;
  if(code==='invalid_credentials')return '用户名或密码不正确，请重新输入。';
  if(code==='USERNAME')return '用户名需为 3–24 位字母、数字、下划线或汉字，不能使用保留名称。';
  if(code==='PASSWORD')return '密码需为 10–72 位英文字母、数字或符号，并同时包含字母和数字。';
  if(code==='USERNAME_UNAVAILABLE')return '该用户名无法注册；如果你已经注册过，请直接登录。';
  if(code==='RATE_LIMIT')return '注册请求较多，请稍后再试。';
  if(code==='REGISTRATION_UNAVAILABLE')return '注册服务暂不可用，请稍后重试。';
  if(code==='email_not_confirmed'||code==='EMAIL_UNCONFIRMED')return '请先验证注册邮箱，可在邮箱验证页面重新发送验证码。';
  if(code==='EMAIL')return '请输入有效的邮箱地址。';
  if(code==='ACCOUNT_UNAVAILABLE')return '用户名或邮箱无法注册；如已注册，请登录或重新发送验证邮件。';
  if(code==='INVALID_CREDENTIALS')return '用户名或密码不正确，请重新输入。';
  if(code==='otp_expired'||code==='OTP')return '验证码无效或已过期，请检查后重试，或重新发送。';
  if(code==='over_request_rate_limit'||status===429)return '操作过于频繁，请稍后重试。';
  if(code==='session_not_found'||code==='refresh_token_not_found'||status===401)return '登录已失效，请重新登录。';
  if(code==='STALE_WRITE'||code==='40001')return '资料已在其他页面更新，请重新读取后再保存。';
  if(code==='PENDING_MUTATION')return '上一次提交结果尚未确认，请先确认该次提交结果。';
  if(code==='54000')return '已达到当前套餐的商品数量或本月订单额度。';
  if(code==='SESSION_CHANGED')return '登录身份已改变，请重新读取资料。';
  if(error?.name==='AbortError'||error?.name==='TimeoutError'||/fetch|network|timeout/i.test(error?.message||''))
    return '连接超时或网络不可用，请检查网络后重试。';
  if(code==='42501'||status===403)return '你没有访问此资料的权限，或邮箱尚未确认。';
  if(code==='22023'&&/^[\u3400-\u9fff]/.test(error?.message||''))return error.message;
  if(code==='23514'||code==='22023'||code==='23505')return '资料格式不符合要求，或存在重复商品明细，请检查填写内容。';
  return '操作未完成，请稍后重试；页面尚未确认保存成功。';
}

function fail(code) {throw Object.assign(new Error(code),{code});}
function result(response){if(response.error)throw response.error;return response.data;}

export function moneyToCents(value){
  const text=String(value).trim();
  if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(text))fail('22023');
  const [whole,fraction='']=text.split('.'),cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(cents>1000000000000)fail('22023');return cents;
}

export async function validateUpload(file,document=false){
  if(!file||file.size<=0||file.size>1048576)throw {code:'22023',message:'请选择不超过 1MB 的非空文件'};
  const header=new Uint8Array(await file.slice(0,16).arrayBuffer());
  const ascii=(start,end)=>String.fromCharCode(...header.slice(start,end));
  const types=document?{'application/pdf':['pdf',ascii(0,5)==='%PDF-']}:{
    'image/jpeg':['jpg',header[0]===255&&header[1]===216&&header[2]===255],
    'image/png':['png',[137,80,78,71,13,10,26,10].every((v,i)=>header[i]===v)],
    'image/webp':['webp',ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP']
  };
  const match=types[file.type];if(!match?.[1])throw {code:'22023',message:document?'请选择有效的 PDF 文件':'请选择有效的 JPG、PNG 或 WebP 图片'};
  return match[0];
}

export function tabStorageKey(base,storage){
  if(!storage?.getItem||!storage?.setItem)return base;
  let tab=storage.getItem('xdys-tab-id');
  if(!/^[0-9a-f-]{36}$/.test(tab||'')){tab=crypto.randomUUID();storage.setItem('xdys-tab-id',tab);}
  const key=base+'.tab-'+tab;
  // Upgrade the original tab-local session without exposing it or logging it.
  for(const suffix of ['', '.pending']){
    const old=storage.getItem(base+suffix);
    if(old&&!storage.getItem(key+suffix)){storage.setItem(key+suffix,old);storage.removeItem(base+suffix);}
  }
  return key;
}

export function createMerchantService(config,{client,storage,onSessionChange=()=>{}}={}) {
  const safe=validateConfig(config);
  if(!safe)return null;
  const baseKey='xdys-dev-'+new URL(safe.url).hostname.split('.')[0];
  const storageKey=client?baseKey:tabStorageKey(baseKey,storage);
  const db=client||createClient(safe.url,safe.publishableKey,{
    auth:{storage,storageKey,persistSession:true,
      autoRefreshToken:true,detectSessionInUrl:false},
    global:{fetch:(url,init={})=>fetch(url,{...init,signal:init.signal?
      AbortSignal.any([init.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)})}
  });
  let generation=0, identity=null;
  const pendingKey=storageKey+'.pending';
  let memoryPending=null;
  function pendingRead(){
    if(!storage)return memoryPending;
    const raw=storage.getItem(pendingKey);return raw?JSON.parse(raw):null;
  }
  function pendingWrite(value){
    memoryPending=value;
    if(storage){if(value)storage.setItem(pendingKey,JSON.stringify(value));else storage.removeItem(pendingKey);}
  }
  const subscription=db.auth.onAuthStateChange((event,session)=>{
    const next=session?.user?.id||null;
    if(identity!==next||event==='SIGNED_OUT'){
      if(event==='SIGNED_OUT'||identity&&identity!==next)pendingWrite(null);
      identity=next;generation++;
    }
    // Do not await Supabase calls inside its auth callback (the auth lock is held).
    onSessionChange({event,userId:next});
  }).data.subscription;
  async function user(){const data=result(await db.auth.getUser());if(!data.user)fail('session_not_found');return data.user;}
  async function workspace(){
    const ticket=generation, u=await user();
    const [shop,profile]=await Promise.all([
      db.from('shops').select('*').eq('owner_id',u.id).maybeSingle().then(result),
      db.from('profiles').select('*').eq('id',u.id).maybeSingle().then(result)
    ]);
    const access=shop?result(await db.rpc('get_shop_access',{p_shop_id:shop.id})):null;
    if(ticket!==generation)fail('SESSION_CHANGED');
    return {user:{id:u.id,email:u.app_metadata?.account_type==='username'?'':u.email,username:u.app_metadata?.username||'',accountType:u.app_metadata?.account_type||'email',emailConfirmed:u.app_metadata?.account_type!=='username'&&!!u.email_confirmed_at},shop,profile,access};
  }
  async function update(table,row,fields){
    const ticket=generation,u=await user();
    const ownerField=table==='shops'?'owner_id':'id';
    const data=result(await db.from(table).update(fields).eq('id',row.id).eq(ownerField,u.id)
      .eq('version',row.version).select('*').maybeSingle());
    if(ticket!==generation)fail('SESSION_CHANGED');
    if(!data)fail('STALE_WRITE');return data;
  }
  async function checked(operation){
    const ticket=generation;await user();const value=await operation();
    if(ticket!==generation)fail('SESSION_CHANGED');return value;
  }
  async function allRows(table,shopId,sorts){
    let rows=[];
    for(let offset=0;;offset+=500){
      let query=db.from(table).select('*').eq('shop_id',shopId);
      for(const column of sorts)query=query.order(column,{ascending:true});
      const batch=result(await query.range(offset,offset+499));rows.push(...batch);
      if(batch.length<500)return rows;
    }
  }
  async function runPending(pending){
    const ticket=generation,u=await user();
    if(pending.userId!==u.id||ticket!==generation)fail('SESSION_CHANGED');
    const response=await db.rpc(pending.operation,pending.args);
    if(ticket!==generation)fail('SESSION_CHANGED');
    if(response.error){
      // Known 4xx responses did not commit. Network/5xx outcomes retain the exact
      // request UUID and payload so a retry can replay the transaction safely.
      if(response.status>=400&&response.status<500||/^[0-9A-Z]{5}$/.test(response.error.code||''))pendingWrite(null);
      throw response.error;
    }
    pendingWrite(null);return response.data;
  }
  async function mutate(operation,shopId,args,requestId=null){
    const ticket=generation,u=await user();if(ticket!==generation)fail('SESSION_CHANGED');
    let pending=pendingRead();
    const input={p_shop_id:shopId,...args};
    if(pending){
      const {p_request_id,...previous}=pending.args;
      if(pending.userId!==u.id||pending.operation!==operation||JSON.stringify(previous)!==JSON.stringify(input))fail('PENDING_MUTATION');
    }else{
      pending={userId:u.id,operation,args:{...input,p_request_id:requestId||crypto.randomUUID()}};
      pendingWrite(pending); // If storage is full, do not send a non-recoverable request.
    }
    return runPending(pending);
  }
  async function imageLinks(bucket,paths){
    if(!paths.length)return new Map();
    const links=result(await db.storage.from(bucket).createSignedUrls([...new Set(paths)],300));
    return new Map(links.filter(l=>!l.error&&l.signedUrl).map(l=>[l.path,l.signedUrl]));
  }
  return {
    async register(username,password,email){
      let normalized;try{normalized=normalizeUsername(username);validateRegistrationPassword(password);email=normalizeRegistrationEmail(email);}catch(e){throw {code:e.message};}
      const response=await fetch(safe.url+'/functions/v1/merchant-register',{method:'POST',headers:{'content-type':'application/json',apikey:safe.publishableKey},body:JSON.stringify({username:normalized,password,email}),signal:AbortSignal.timeout(25000)});
      const data=await response.json().catch(()=>({}));if(!response.ok||data.ok!==true)throw {code:['USERNAME','PASSWORD','EMAIL','ACCOUNT_UNAVAILABLE','RATE_LIMIT'].includes(data.code)?data.code:'REGISTRATION_UNAVAILABLE'};
      return {username:normalized,email,delivered:data.delivered===true};
    },
    async resendVerification(email){
      try{email=normalizeRegistrationEmail(email);}catch{throw {code:'EMAIL'};}
      result(await db.auth.resend({type:'signup',email}));
    },
    async verifyEmail(email,token){
      try{email=normalizeRegistrationEmail(email);}catch{throw {code:'EMAIL'};}
      if(!/^\d{6,10}$/.test(String(token).trim()))throw {code:'OTP'};
      result(await db.auth.verifyOtp({type:'signup',email,token:String(token).trim()}));
      return workspace();
    },
    async signIn(account,password){
      if(account.includes('@'))result(await db.auth.signInWithPassword({email:account.trim(),password}));
      else{
        let username;try{username=normalizeUsername(account);}catch{throw {code:'invalid_credentials'};}
        const response=await fetch(safe.url+'/functions/v1/merchant-register',{method:'POST',headers:{'content-type':'application/json',apikey:safe.publishableKey},body:JSON.stringify({action:'login',username,password}),signal:AbortSignal.timeout(25000)});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.session)throw {code:['EMAIL_UNCONFIRMED','RATE_LIMIT'].includes(data.code)?data.code:'invalid_credentials'};
        result(await db.auth.setSession(data.session));
      }
      return workspace();
    },
    async restore(){
      const data=result(await db.auth.getSession());
      if(!data.session)return null;
      return workspace();
    },
    workspace,
    async createShop(fields){
      await user();
      result(await db.rpc('create_shop',{
        p_name:fields.name.trim(),p_contact_name:fields.contact_name.trim(),
        p_pickup_location:fields.pickup_location.trim(),p_industry:fields.industry.trim()
      }));return workspace();
    },
    saveShop:(row,fields)=>update('shops',row,{
      name:fields.name.trim(),contact_name:fields.contact_name.trim(),
      contact_phone:fields.contact_phone.trim(),pickup_location:fields.pickup_location.trim(),industry:fields.industry.trim()
    }),
    saveProfile:(row,fields)=>update('profiles',row,{
      display_name:fields.display_name.trim(),title:fields.title.trim(),phone:fields.phone.trim(),
      contact_email:fields.contact_email.trim(),bio:fields.bio.trim()
    }),
    catalog:shopId=>checked(async()=>{
      const [products,recipe,components]=await Promise.all([
        allRows('products',shopId,['id']),allRows('recipe_ingredients',shopId,['product_id','position']),
        allRows('product_components',shopId,['gift_id','component_id'])
      ]);
      const links=await imageLinks('merchant-images',products.map(p=>p.photo_path).filter(Boolean));
      return products.map(p=>({...p,photo_url:links.get(p.photo_path)||'',recipe:recipe.filter(r=>r.product_id===p.id),
        components:components.filter(c=>c.gift_id===p.id)}));
    }),
    orders:(shopId,{offset=0,date='',startDate='',endDate='',sort='desc',search=''}={})=>checked(async()=>{
      let query=db.from('orders').select('*,items:order_items(product_id,quantity,product_name,unit_price_cents,line_total_cents,position)',{count:'exact'})
        .eq('shop_id',shopId).order('delivery_date',{ascending:sort==='asc'}).order('delivery_time',{ascending:sort==='asc'}).order('id',{ascending:sort==='asc'});
      if(startDate&&endDate&&startDate>endDate)throw {code:'22023',message:'开始日期不能晚于结束日期'};
      if(date)query=query.eq('delivery_date',date);
      if(startDate)query=query.gte('delivery_date',startDate);
      if(endDate)query=query.lte('delivery_date',endDate);
      if(search)query=query.ilike('customer_name','%'+search.replace(/[%_\\]/g,'\\$&')+'%');
      const response=await query.range(offset,offset+24);return {rows:result(response),count:response.count};
    }),
    order:(shopId,orderId)=>checked(async()=>result(await db.from('orders').select('*,items:order_items(product_id,quantity,product_name,unit_price_cents,line_total_cents,position)').eq('shop_id',shopId).eq('id',orderId).maybeSingle())),
    orderEvents:(shopId,orderId)=>checked(async()=>result(await db.from('order_events')
      .select('id,event_type,created_at,details').eq('shop_id',shopId).eq('order_id',orderId)
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(50))),
    saveProduct:(shopId,product,version=null)=>mutate('save_product',shopId,{p_product:product,p_expected_version:version}),
    saveOrder:(shopId,order,version=null)=>mutate('save_order',shopId,{p_order:order,p_expected_version:version}),
    dashboard:(shopId,day)=>checked(async()=>{
      const columns='id,order_number,customer_name,delivery_date,delivery_time,delivery_method,total_cents,paid_cents,confirmed,cancelled,stage,items:order_items(quantity)';
      const [recent,pending]=await Promise.all([
        db.from('orders').select(columns).eq('shop_id',shopId).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(3),
        db.from('orders').select('id',{count:'exact',head:true}).eq('shop_id',shopId).eq('cancelled',false).eq('confirmed',false)
      ]);
      let today=[];
      for(let offset=0;;offset+=500){
        const batch=result(await db.from('orders').select(columns).eq('shop_id',shopId).eq('delivery_date',day).order('id',{ascending:true}).range(offset,offset+499));
        today.push(...batch);if(batch.length<500)break;
      }
      result(pending);return {recent:result(recent),today,pending:pending.count||0};
    }),
    async importOrder(shopId,externalId,order){
      if(!externalId||externalId.length>80)fail('22023');
      const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('xdys-import-v1:'+shopId+':'+externalId)));
      bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
      const hex=[...bytes.slice(0,16)].map(b=>b.toString(16).padStart(2,'0')).join('');
      const id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
      return mutate('save_order',shopId,{p_order:order,p_expected_version:null},id);
    },
    exportOrders:(shopId,filter={})=>checked(async()=>{
      if(filter.startDate&&filter.endDate&&filter.startDate>filter.endDate)throw {code:'22023',message:'开始日期不能晚于结束日期'};
      const [rows,items]=await Promise.all([allRows('orders',shopId,['id']),allRows('order_items',shopId,['id'])]);
      return rows.filter(o=>(!filter.date||o.delivery_date===filter.date)&&(!filter.startDate||o.delivery_date>=filter.startDate)&&(!filter.endDate||o.delivery_date<=filter.endDate)&&(!filter.search||o.customer_name.toLocaleLowerCase().includes(filter.search.toLocaleLowerCase())))
        .sort((a,b)=>(filter.sort==='asc'?1:-1)*(a.delivery_date.localeCompare(b.delivery_date)||a.delivery_time.localeCompare(b.delivery_time)||a.id.localeCompare(b.id)))
        .map(o=>({...o,items:items.filter(i=>i.order_id===o.id)}));
    }),
    backup:()=>checked(async()=>{
      const w=await workspace();if(!w.shop)fail('42501');
      return result(await db.rpc('export_business_backup',{p_shop_id:w.shop.id}));
    }),
    reportError:(shopId,area,error)=>checked(async()=>{
      const allowed=['orders','products','production','materials','files','settings','profile','workspace','pricing'];
      if(!allowed.includes(area))area='workspace';
      const c=String(error?.code||''),status=Number(error?.status||0);
      const code=error?.name==='TimeoutError'?'timeout':/network|fetch|timeout/i.test(error?.message||'')?'network':
        c==='40001'||c==='STALE_WRITE'?'conflict':c==='54000'?'quota':c==='42501'||status===403?'permission':
        ['22023','23514','23505'].includes(c)?'validation':status>=500?'server':'unknown';
      return result(await db.rpc('report_merchant_error',{p_shop_id:shopId,p_area:area,p_code:code}));
    }),
    changeStatus:(shopId,order,action,data={})=>mutate('change_order_status',shopId,{
      p_order_id:order.id,p_action:action,p_expected_version:order.version,p_data:data
    }),
    production:(shopId,date)=>checked(async()=>result(await db.rpc('get_production_preview',{p_shop_id:shopId,p_date:date}))),
    plans:(shopId,date)=>checked(async()=>result(await db.from('production_plans').select('*')
      .eq('shop_id',shopId).eq('production_date',date).order('revision',{ascending:false}).limit(100))),
    setQuantity:(shopId,date,row,quantity,version=null)=>mutate('set_production_quantity',shopId,{
      p_date:date,p_product_id:row.product_id,p_quantity:quantity,p_expected_version:version
    }),
    generatePlan:(shopId,date,preview)=>mutate('generate_production_plan',shopId,{
      p_date:date,p_expected_revision:preview.latest_plan?.revision||0,p_expected_fingerprint:preview.preview.fingerprint
    }),
    materials:(shopId,date,planId=null)=>checked(async()=>result(await db.rpc('get_materials',{
      p_shop_id:shopId,p_date:date,p_plan_id:planId
    }))),
    saveMaterial:(shopId,date,row,available,ready,fingerprint,planId=null)=>mutate('save_material_check',shopId,{
      p_date:date,p_kind:row.kind,p_name:row.name,p_available:available,p_ready:ready,
      p_expected_version:row.version??null,p_expected_fingerprint:fingerprint,p_plan_id:planId
    }),
    fileLinks:w=>checked(async()=>{
      const [avatar,images,documents]=await Promise.all([
        imageLinks('merchant-avatars',[w.profile?.avatar_path].filter(Boolean)),
        imageLinks('merchant-images',[w.shop?.logo_path].filter(Boolean)),
        imageLinks('merchant-documents',[w.shop?.attachment_path].filter(Boolean))
      ]);
      return {avatar:avatar.get(w.profile?.avatar_path)||'',logo:images.get(w.shop?.logo_path)||'',document:documents.get(w.shop?.attachment_path)||''};
    }),
    async uploadFile(kind,row,file,shopId=null){
      const ticket=generation,u=await user(),extension=await validateUpload(file,kind==='document');
      if(ticket!==generation)fail('SESSION_CHANGED');
      if(pendingRead())fail('PENDING_MUTATION');
      const fileId=crypto.randomUUID();let bucket,path;
      if(kind==='avatar'){
        if(row.id!==u.id)fail('42501');bucket='merchant-avatars';path=u.id+'/avatars/'+fileId+'.'+extension;
      }else if(kind==='logo'){bucket='merchant-images';path=row.id+'/logos/'+fileId+'.'+extension;}
      else if(kind==='document'){bucket='merchant-documents';path=row.id+'/attachments/'+fileId+'.pdf';}
      else if(kind==='product'){bucket='merchant-images';path=shopId+'/products/'+row.id+'/'+fileId+'.'+extension;}
      else fail('22023');
      result(await db.storage.from(bucket).upload(path,file,{upsert:false,contentType:file.type,cacheControl:'300'}));
      if(ticket!==generation)fail('SESSION_CHANGED');
      try{
        const record=kind==='product'?await mutate('save_product',shopId,{p_product:{id:row.id,name:row.name,price_cents:row.price_cents,photo_path:path},p_expected_version:row.version}):
          await update(kind==='avatar'?'profiles':'shops',row,{[kind==='avatar'?'avatar_path':kind==='logo'?'logo_path':'attachment_path']:path});
        return record;
      }catch(e){throw {...e,message:e.message,uploadedPath:path};}
    },
    isolationProbe:(foreignShopId,file=null)=>checked(async()=>{
      const own=await workspace();
      if(!/^[0-9a-f-]{36}$/.test(foreignShopId)||foreignShopId===own.shop?.id)throw {code:'22023',message:'请填写另一个受控测试店铺的 ID'};
      const [shops,products,orders]=await Promise.all(['shops','products','orders'].map(table=>db.from(table).select('id').eq(table==='shops'?'id':'shop_id',foreignShopId).then(result)));
      const access=await db.rpc('get_shop_access',{p_shop_id:foreignShopId});
      // Deliberately attempt a harmless product in a controlled test shop. Correct
      // ownership checks must reject before any write or quota mutation occurs.
      const write=await db.rpc('save_product',{p_shop_id:foreignShopId,p_request_id:crypto.randomUUID(),p_product:{name:'隔离验证（不应创建）',price_cents:0},p_expected_version:null});
      let fileDenied=null;
      if(file?.path&&['merchant-avatars','merchant-images','merchant-documents'].includes(file.bucket)){
        const response=await db.storage.from(file.bucket).createSignedUrls([file.path],60);
        fileDenied=Boolean(response.error&&Number(response.error.status)>=400&&Number(response.error.status)<500)||
          Boolean(response.data?.length&&response.data.every(x=>x.error&&!x.signedUrl));
      }
      return {shopRows:shops.length,productRows:products.length,orderRows:orders.length,
        accessDenied:access.error?.code==='42501',writeDenied:write.error?.code==='42501',fileDenied};
    }),
    async pending(){const u=await user(),p=pendingRead();return p?.userId===u.id?p:null;},
    pendingLocal(){const p=pendingRead();return p?.userId===identity?p:null;},
    async retryPending(){const p=pendingRead();if(!p)fail('22023');return runPending(p);},
    async signOut(){
      generation++;identity=null;
      pendingWrite(null);
      // Local scope removes this tab's session without logging out other devices.
      try{result(await db.auth.signOut({scope:'local'}));}
      finally{await storage?.removeItem(storageKey);}
    },
    dispose(){subscription.unsubscribe();db.auth.stopAutoRefresh();}
  };
}
