import assert from 'node:assert/strict';
import {createMerchantService,validateConfig,friendlyError,moneyToCents,tabStorageKey} from './cloud-service.mjs';

const config={url:'https://abcdefghijklmnopqrst.supabase.co',publishableKey:'sb_publishable_test_only'};
assert.equal(validateConfig({}),null);
{
  const old=new Map([['base','old-session-placeholder'],['base.pending','pending-placeholder']]);
  const storage={getItem:k=>old.get(k)||null,setItem:(k,v)=>old.set(k,v),removeItem:k=>old.delete(k)};
  const key=tabStorageKey('base',storage);
  assert.equal(old.get(key),'old-session-placeholder');assert.equal(old.get(key+'.pending'),'pending-placeholder');
  assert.equal(tabStorageKey('base',storage),key,'reload reuses the same SDK channel');
  const another=new Map(),other={getItem:k=>another.get(k)||null,setItem:(k,v)=>another.set(k,v),removeItem:k=>another.delete(k)};
  assert.notEqual(tabStorageKey('base',other),key,'independent tabs have independent auth broadcast channels');
}
for(const bad of ['sb_secret_never_browser','eyJhbGciOiJIUzI1NiJ9.fake.jwt','service_role'])
  assert.throws(()=>validateConfig({...config,publishableKey:bad}));
assert.throws(()=>validateConfig({...config,url:'https://untrusted.example'}));
assert.throws(()=>validateConfig({...config,url:config.url+'/?token=123'}));
assert.equal(friendlyError({code:'invalid_credentials'}),'用户名或密码不正确，请重新输入。');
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
  const removed=[],stored=new Map();
  const service=createMerchantService(config,{client,storage:{getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>{stored.delete(key);removed.push(key);}}});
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
  assert(f.removed.includes('xdys-dev-abcdefghijklmnopqrst'),'local session is removed even when remote logout fails');
  assert.deepEqual(f.calls.at(-1),['signOut',{scope:'local'}]);
}
assert.equal(moneyToCents('12.30'),1230);
assert.equal(moneyToCents('0.01'),1);
assert.equal(moneyToCents('10000000000.00'),1000000000000);
assert.throws(()=>moneyToCents('10000000000.01'));
for(const bad of ['-1','1.001','NaN','Infinity','1e2'])assert.throws(()=>moneyToCents(bad));
{
  const values=new Map(),calls=[];let callback,attempt=0;
  const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const client={auth:{onAuthStateChange:fn=>{callback=fn;return {data:{subscription:{unsubscribe(){}}}};},
    getUser:async()=>({data:{user:{id:'owner-a'}},error:null}),stopAutoRefresh(){}},
    rpc:async(name,args)=>{
      calls.push({name,args:structuredClone(args)});attempt++;
      return attempt===1?{status:0,error:{message:'Failed to fetch'}}:{data:{id:'server-order',total_cents:1230},error:null,status:200};
    }};
  const svc=createMerchantService(config,{client,storage});callback('SIGNED_IN',{user:{id:'owner-a'}});
  await assert.rejects(svc.saveOrder('shop-a',{customer_name:'测试',paid_cents:0,items:[{product_id:'product-a',quantity:1}]}));
  assert(svc.pendingLocal(),'unknown outcome must retain the original request');
  await assert.rejects(svc.saveOrder('shop-a',{customer_name:'changed'}),{code:'PENDING_MUTATION'});
  // A page reload creates a new service but keeps the tab-scoped pending receipt.
  const restored=createMerchantService(config,{client,storage});callback('SIGNED_IN',{user:{id:'owner-a'}});
  const retry=await restored.retryPending();assert.equal(retry.total_cents,1230);
  assert.deepEqual(calls[0],calls[1],'retry uses the same UUID and identical payload');
  assert.equal(restored.pendingLocal(),null);
  assert(!('total_cents' in calls[0].args.p_order),'client never invents order totals');
}
{
  const values=new Map();let callback;
  const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const client={auth:{onAuthStateChange:fn=>{callback=fn;return {data:{subscription:{unsubscribe(){}}}};},
    getUser:async()=>({data:{user:{id:'owner-a'}},error:null}),stopAutoRefresh(){}},
    rpc:async(name,args)=>args.p_product.name==='quota'?{status:500,error:{code:'54000',message:'quota'}}:{status:409,error:{code:'40001',message:'stale'}}};
  const svc=createMerchantService(config,{client,storage});callback('SIGNED_IN',{user:{id:'owner-a'}});
  await assert.rejects(svc.saveProduct('shop-a',{name:'旧版本商品',price_cents:100},1),{code:'40001'});
  assert.equal(svc.pendingLocal(),null,'explicit server rejection must not trap the user behind an uncertain submission');
  await assert.rejects(svc.saveProduct('shop-a',{name:'quota',price_cents:100}),{code:'54000'});
  assert.equal(svc.pendingLocal(),null,'SQL quota rejection rolls back even when PostgREST maps it to HTTP 500');
  assert(friendlyError({code:'40001'}).includes('重新读取'));
}
console.log('PASS: cloud config rejects privileged keys, tenant scoping, verified identity, server shop creation, optimistic concurrency, field allowlists, session-race protection and local logout cleanup');

{
  const t=fake();
  const order={customer_name:'import test',items:[]};
  await t.service.importOrder('shop-a','IMPORT-001',order);
  await t.service.importOrder('shop-a','IMPORT-001',order);
  await t.service.importOrder('shop-b','IMPORT-001',order);
  const writes=t.calls.filter(([name])=>name==='save_order');
  assert.equal(writes[0][1].p_request_id,writes[1][1].p_request_id,'repeated import reuses the request');
  assert.notEqual(writes[0][1].p_request_id,writes[2][1].p_request_id,'import IDs are scoped to the shop');
}

{
  const queries=[];
  const client={auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),getUser:async()=>({data:{user:{id:'owner-a'}}}),stopAutoRefresh(){}},
    from(table){const q={table,filters:[]};queries.push(q);const chain={select(columns,options){q.options=options;return chain;},eq(k,v){q.filters.push([k,v]);return chain;},order(){return chain;},limit(){return Promise.resolve({data:[],error:null});},range(start,end){q.range=[start,end];return Promise.resolve({data:start===0?Array.from({length:500},(_,i)=>({id:i})):[],error:null});},then(resolve,reject){return Promise.resolve({data:[],count:2,error:null}).then(resolve,reject);}};return chain;}};
  const service=createMerchantService(config,{client});
  const report=await service.dashboard('shop-a','2026-11-30');
  assert.equal(report.today.length,500);assert.equal(report.pending,2);
  assert(queries.every(q=>q.filters.some(([k,v])=>k==='shop_id'&&v==='shop-a')),'all dashboard queries are explicitly tenant-scoped');
  const daily=queries.filter(q=>q.range);assert.equal(daily.length,2,'read all date pages without silently truncating');
  assert(daily.every(q=>q.filters.some(([k,v])=>k==='delivery_date'&&v==='2026-11-30')));
}

{
  const f=fake();await f.service.reportError('shop-a','orders',{code:'40001',message:'secret customer password URL token'});
  const args=f.calls.find(([n])=>n==='report_merchant_error')[1];
  assert.deepEqual(args,{p_shop_id:'shop-a',p_area:'orders',p_code:'conflict'});
  assert(!JSON.stringify(args).includes('secret'));
  await f.service.backup();assert(f.calls.some(([n])=>n==='export_business_backup'));
}
