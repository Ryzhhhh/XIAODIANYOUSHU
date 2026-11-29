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
  if(code==='invalid_credentials')return '邮箱或密码不正确，请重新输入。';
  if(code==='email_not_confirmed')return '此账号还未完成邮箱确认，请联系测试管理员。';
  if(code==='over_request_rate_limit'||status===429)return '操作过于频繁，请稍后重试。';
  if(code==='session_not_found'||code==='refresh_token_not_found'||status===401)return '登录已失效，请重新登录。';
  if(code==='STALE_WRITE')return '资料已在其他页面更新，请重新读取后再保存。';
  if(code==='SESSION_CHANGED')return '登录身份已改变，请重新读取资料。';
  if(error?.name==='AbortError'||error?.name==='TimeoutError'||/fetch|network|timeout/i.test(error?.message||''))
    return '连接超时或网络不可用，请检查网络后重试。';
  if(code==='42501'||status===403)return '你没有访问此资料的权限，或邮箱尚未确认。';
  if(code==='23514'||code==='22023')return '资料格式不符合要求，请检查填写内容。';
  return '操作未完成，请稍后重试；页面尚未确认保存成功。';
}

function fail(code) {throw Object.assign(new Error(code),{code});}
function result(response){if(response.error)throw response.error;return response.data;}

export function createMerchantService(config,{client,storage,onSessionChange=()=>{}}={}) {
  const safe=validateConfig(config);
  if(!safe)return null;
  const storageKey='xdys-dev-'+new URL(safe.url).hostname.split('.')[0];
  const db=client||createClient(safe.url,safe.publishableKey,{
    auth:{storage,storageKey,persistSession:true,
      autoRefreshToken:true,detectSessionInUrl:false},
    global:{fetch:(url,init={})=>fetch(url,{...init,signal:init.signal?
      AbortSignal.any([init.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)})}
  });
  let generation=0, identity=null;
  const subscription=db.auth.onAuthStateChange((event,session)=>{
    const next=session?.user?.id||null;
    if(identity!==next||event==='SIGNED_OUT'){identity=next;generation++;}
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
    return {user:{id:u.id,email:u.email,emailConfirmed:!!u.email_confirmed_at},shop,profile,access};
  }
  async function update(table,row,fields){
    const ticket=generation,u=await user();
    const ownerField=table==='shops'?'owner_id':'id';
    const data=result(await db.from(table).update(fields).eq('id',row.id).eq(ownerField,u.id)
      .eq('version',row.version).select('*').maybeSingle());
    if(ticket!==generation)fail('SESSION_CHANGED');
    if(!data)fail('STALE_WRITE');return data;
  }
  return {
    async signIn(email,password){
      result(await db.auth.signInWithPassword({email:email.trim(),password}));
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
    async signOut(){
      generation++;identity=null;
      // Local scope removes this tab's session without logging out other devices.
      try{result(await db.auth.signOut({scope:'local'}));}
      finally{await storage?.removeItem(storageKey);}
    },
    dispose(){subscription.unsubscribe();db.auth.stopAutoRefresh();}
  };
}
