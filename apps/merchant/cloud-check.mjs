import assert from 'node:assert/strict';
import {createMerchantService,validateConfig,friendlyError} from './cloud-service.mjs';

const config={url:'https://abcdefghijklmnopqrst.supabase.co',publishableKey:'sb_publishable_test_only'};
assert.equal(validateConfig({}),null);
for(const bad of ['sb_secret_never_browser','eyJhbGciOiJIUzI1NiJ9.fake.jwt','service_role'])
  assert.throws(()=>validateConfig({...config,publishableKey:bad}));
assert.throws(()=>validateConfig({...config,url:'https://untrusted.example'}));
assert.throws(()=>validateConfig({...config,url:config.url+'/?token=123'}));
assert.equal(friendlyError({code:'invalid_credentials'}),'邮箱或密码不正确，请重新输入。');
assert(!friendlyError({message:'private database detail'}).includes('database'));

function fake(){
  const queries=[],calls=[],user={id:'user-a',email:'owner@example.invalid',email_confirmed_at:'2026-11-29T00:00:00Z'};
  let callback,session={user},nextUpdate={id:'shop-a',version:3},queryHook=()=>{},signOutError=null;
  const client={
    auth:{
      onAuthStateChange(fn){callback=fn;return {data:{subscription:{unsubscribe(){}}}};},
      async getSession(){return {data:{session},error:null};},
      async getUser(){return {data:{user:session?.user||null},error:null};},
      async signInWithPassword(args){calls.push(['signIn',args]);session={user};callback('SIGNED_IN',session);return {data:{session},error:null};},
      async signOut(args){calls.push(['signOut',args]);if(signOutError)return {error:signOutError};session=null;callback('SIGNED_OUT',null);return {error:null};},
      stopAutoRefresh(){}
    },
    from(table){
      const q={table,filters:[],fields:null};queries.push(q);
      const chain={select(){return chain;},eq(k,v){q.filters.push([k,v]);return chain;},
        update(fields){q.fields=fields;return chain;},async maybeSingle(){
          await queryHook(q);
          return {data:q.fields?nextUpdate:table==='shops'?{id:'shop-a',owner_id:user.id,version:2}:
            {id:user.id,display_name:'店长',version:1},error:null};
        }};return chain;
    },
    async rpc(name,args){calls.push([name,args]);return {data:name==='get_shop_access'?{tier:'plus'}:'shop-a',error:null};}
  };
  const removed=[];
  const service=createMerchantService(config,{client,storage:{removeItem:key=>removed.push(key)}});
  return {service,queries,calls,removed,user,emit:(event,s)=>callback(event,s),
    setSession:s=>{session=s;},updateResult:v=>{nextUpdate=v;},
    hook:fn=>{queryHook=fn;},logoutError:e=>{signOutError=e;}};
}

{
  const f=fake();f.setSession(null);
  assert.equal(await f.service.restore(),null);
  assert.equal(f.queries.length,0,'signed-out restore never reads tenant records');
}
{
  const f=fake();const w=await f.service.signIn(' owner@example.invalid ','never-stored');
  assert.equal(w.user.emailConfirmed,true);
  assert.deepEqual(f.calls[0],['signIn',{email:'owner@example.invalid',password:'never-stored'}]);
  assert.deepEqual(f.queries[0].filters,[['owner_id','user-a']]);
  assert.deepEqual(f.queries[1].filters,[['id','user-a']]);
  assert.equal(w.access.tier,'plus');
  assert(!JSON.stringify(w).includes('never-stored'));
  await f.service.createShop({name:' 测试店 ',contact_name:' 店长 ',pickup_location:' 自提点 ',industry:' 烘焙 '});
  assert.deepEqual(f.calls.find(c=>c[0]==='create_shop')[1],{
    p_name:'测试店',p_contact_name:'店长',p_pickup_location:'自提点',p_industry:'烘焙'
  });
}
{
  const f=fake();await f.service.saveShop({id:'shop-a',version:2},{
    name:'新店名',contact_name:'店长',contact_phone:'',pickup_location:'自提点',industry:'',
    owner_id:'user-b',tier:'pro',version:99
  });
  const q=f.queries.at(-1);
  assert.deepEqual(q.filters,[['id','shop-a'],['owner_id','user-a'],['version',2]]);
  assert(!('owner_id' in q.fields));assert(!('tier' in q.fields));assert(!('version' in q.fields));
  f.updateResult(null);
  await assert.rejects(f.service.saveProfile({id:'user-a',version:1},{
    display_name:'店长',title:'',phone:'',contact_email:'',bio:''
  }),{code:'STALE_WRITE'});
}
{
  const f=fake();let fired=false;
  f.hook(()=>{if(!fired){fired=true;f.emit('SIGNED_OUT',null);}});
  await assert.rejects(f.service.workspace(),{code:'SESSION_CHANGED'},'late reads cannot repopulate a logged-out workspace');
}
{
  const f=fake();f.logoutError({message:'network failure'});
  await assert.rejects(f.service.signOut());
  assert.deepEqual(f.removed,['xdys-dev-abcdefghijklmnopqrst'],'local session is removed even when remote logout fails');
  assert.deepEqual(f.calls.at(-1),['signOut',{scope:'local'}]);
}
console.log('PASS: cloud config rejects privileged keys, tenant scoping, verified identity, server shop creation, optimistic concurrency, field allowlists, session-race protection and local logout cleanup');
