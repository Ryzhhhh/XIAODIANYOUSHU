import {normalizeUsername,usernameEmail,validateRegistrationPassword,normalizeRegistrationEmail} from './identity.mjs';
export const allowedOrigin=(origin,productionOrigin='')=>origin===productionOrigin&&['https://work.xiaodianyoushu.com','https://xiaodianyoushu.pages.dev'].includes(productionOrigin)||origin==='http://127.0.0.1:5174'||origin==='http://localhost:5174'||origin==='https://backend-supabase-dev.xiaodianyoushu.pages.dev'||/^https:\/\/[a-f0-9]{8}\.xiaodianyoushu\.pages\.dev$/.test(origin);
async function readBody(request){
  if(Number(request.headers.get('content-length'))>4096)throw Error('BODY');
  const reader=request.body?.getReader();if(!reader)throw Error('BODY');let bytes=0,chunks=[];
  for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>4096){await reader.cancel();throw Error('BODY');}chunks.push(value);}
  const data=new Uint8Array(bytes);let offset=0;for(const c of chunks){data.set(c,offset);offset+=c.length;}
  return JSON.parse(new TextDecoder().decode(data));
}
export function registrationHandler({admin,authClient,ipSalt,productionOrigin=''}){
  return async request=>{
    const origin=request.headers.get('origin')||'';
    const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin'};
    if(allowedOrigin(origin,productionOrigin))headers['Access-Control-Allow-Origin']=origin;
    const reply=(status,code,extra={})=>new Response(JSON.stringify({ok:status>=200&&status<300,code,...extra}),{status,headers});
    if(!allowedOrigin(origin,productionOrigin))return reply(403,'ORIGIN');
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'content-type, apikey','Access-Control-Max-Age':'600'}});
    if(request.method!=='POST')return reply(405,'METHOD');
    if(!request.headers.get('content-type')?.startsWith('application/json'))return reply(415,'CONTENT_TYPE');
    let username,password,email,action;
    try{const body=await readBody(request);action=body.action||'register';
      if(!['register','login'].includes(action))return reply(400,'INPUT');
      username=normalizeUsername(body.username);password=validateRegistrationPassword(body.password);
      if(action==='register')email=normalizeRegistrationEmail(body.email);
    }catch(e){return reply(400,['USERNAME','PASSWORD','EMAIL'].includes(e.message)?e.message:'INPUT');}
    try{
      // IP headers are a secondary throttle, not an authentication boundary. A
      // global atomic quota also limits abuse if a forwarded header is spoofed.
      const ip=(request.headers.get('x-forwarded-for')||'unknown').split(',')[0].trim().slice(0,128);
      const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(ipSalt),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      const hash=async value=>[...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');
      const throttle=await admin.rpc(action==='login'?'consume_username_login_attempt':'consume_username_registration_attempt',{p_ip_hash:await hash('ip:'+ip),p_username_hash:await hash('username:'+username)});
      if(throttle.error||throttle.data!==true)return reply(throttle.error?503:429,throttle.error?'UNAVAILABLE':'RATE_LIMIT');
      if(action==='login'){
        const lookup=await admin.rpc('resolve_merchant_username',{p_username:username});
        if(lookup.error)return reply(503,'UNAVAILABLE');
        // Unknown users still perform a password attempt, and no email address
        // is returned to callers. Each request gets an isolated Auth client.
        const signed=await authClient().auth.signInWithPassword({email:lookup.data||await usernameEmail(username),password});
        password='';
        if(signed.error)return reply(400,signed.error.code==='email_not_confirmed'?'EMAIL_UNCONFIRMED':'INVALID_CREDENTIALS');
        if(!signed.data?.session)return reply(400,'INVALID_CREDENTIALS');
        return reply(200,'SIGNED_IN',{session:{access_token:signed.data.session.access_token,refresh_token:signed.data.session.refresh_token}});
      }
      const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:false,
        app_metadata:{account_type:'email_username',username,username_version:2},user_metadata:{display_name:username}});
      password='';
      if(error){
        if(['email_exists','user_already_exists','unexpected_failure','database_error'].includes(error.code))return reply(409,'ACCOUNT_UNAVAILABLE');
        if(error.code==='weak_password')return reply(400,'PASSWORD');
        return reply(503,'UNAVAILABLE');
      }
      if(!data.user)return reply(503,'UNAVAILABLE');
      // Do not auto-confirm. SMTP sends Supabase's single-use signup token.
      // If delivery fails the unconfirmed account can retry from verification.
      let delivered=false;
      try{const sent=await authClient().auth.resend({type:'signup',email});delivered=!sent.error;}catch{}
      return reply(201,'VERIFY_EMAIL',{delivered});
    }catch{return reply(503,'UNAVAILABLE');}
    finally{password='';}
  };
}
