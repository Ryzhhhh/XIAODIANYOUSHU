import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const oldOrder={id:'order-a',order_number:'XD-test',customer_name:'<img src=x onerror=alert(1)>',customer_phone:'',
  production_date:'2026-11-29',delivery_date:'2026-11-29',delivery_time:'14:00:00',delivery_method:'pickup',
  address:'测试地点',confirmed:true,stage:2,cancelled:false,paid_cents:1000,total_cents:2460,
  items:[{product_id:'product-a',product_name:'旧商品名',quantity:2,unit_price_cents:1230,position:0}]};
let tier='plus',message='',draws=0;
const api={pendingLocal:()=>null,catalog:async()=>[
  {id:'product-a',kind:'standard',name:'新商品名',description:'',price_cents:2000,batch_yield:6,archived:false,recipe:[],components:[]},
  {id:'gift-a',kind:'gift',name:'测试礼盒',description:'',price_cents:5000,archived:false,components:[],recipe:[]}
],orders:async()=>({rows:[oldOrder],count:1}),orderEvents:async()=>[]};
const context={window:{},esc,structuredClone,document:{querySelector:()=>null},MerchantCloud:{},console};
vm.createContext(context);vm.runInContext(await readFile(new URL('./public/cloud-commerce.js',import.meta.url),'utf8'),context);
const commerce=context.window.createCloudCommerce({service:()=>api,workspace:()=>({shop:{id:'shop-a'},access:{tier}}),
  epoch:()=>1,draw:()=>draws++,message:t=>{message=t;},run:async fn=>fn()});
await commerce.hydrate();
let html=commerce.view('cloud-orders');
assert(html.includes('旧商品名'),'order list uses the frozen item name');
assert(html.includes('¥24.60'));
assert(!html.includes('<img src=x'),'customer names are escaped');
await commerce.click({dataset:{commerce:'detail',id:'order-a'}});
html=commerce.view('cloud-orders');
assert(html.includes('¥12.30'),'detail uses the frozen unit price after catalog price changes');
assert(!html.includes('¥20.00'),'current catalog price cannot change historical detail');
assert(html.includes('待收 ¥14.60'),'delivery must not fabricate a paid-in-full record');
await commerce.click({dataset:{commerce:'edit-order',id:'order-a'}});
assert(commerce.view('cloud-orders').includes('name="reopen" required'),'editing a delivered order requires explicit reopen acknowledgement');
await commerce.click({dataset:{commerce:'back-orders'}});
tier='free';await commerce.click({dataset:{commerce:'new-order'}});
html=commerce.view('cloud-orders');
assert(!html.includes('value="gift-a"'),'Free cannot add a new gift line');
commerce.reset();await commerce.click({dataset:{commerce:'back-orders'}});
assert(!commerce.view('cloud-orders').includes('旧商品名'),'tenant reset clears all order data');
assert(draws>0);
console.log('PASS: cloud order snapshots, decimal amounts, unpaid delivery display, XSS escaping, delivered-order acknowledgement, Free gift filtering and tenant reset');

// Exercise the submitted filters and the exact arguments sent to query/export.
let queryArgs,exportArgs;
api.orders=async(_shop,args)=>{queryArgs=args;return {rows:[oldOrder],count:1};};
api.exportOrders=async(_shop,args)=>{exportArgs=args;return [];};
context.FormData=class{constructor(form){this.values=form.values;}get(key){return this.values[key]||'';}};
context.MerchantTransfer={csv:()=>'',download:()=>{}};
await commerce.hydrate();assert.equal(queryArgs.startDate,'');assert.equal(queryArgs.endDate,'');
const filterForm=values=>({dataset:{commerceForm:'filter'},values,querySelector:()=>null});
await commerce.submit(filterForm({deliveryStart:'2026-12-01',deliveryEnd:'2026-12-04',search:'客户'}));
assert.equal(queryArgs.startDate,'2026-12-01');assert.equal(queryArgs.endDate,'2026-12-04');assert.equal(queryArgs.offset,0);
await commerce.click({dataset:{commerce:'export-orders'}});
assert.deepEqual(JSON.parse(JSON.stringify(exportArgs)),{startDate:'2026-12-01',endDate:'2026-12-04',sort:'desc',search:'客户'});
await commerce.submit(filterForm({deliveryStart:'2026-12-05',deliveryEnd:'2026-12-01'}));
assert.equal(queryArgs.startDate,'2026-12-01','reversed range must not change applied filters');
await commerce.click({dataset:{commerce:'clear-filter'}});assert.equal(queryArgs.startDate,'');assert.equal(queryArgs.endDate,'');assert.equal(queryArgs.search,'');
console.log('PASS: cloud range query, export consistency, reversed range rejected and clear restores all');

await commerce.change({name:'orderSort',value:'asc'});assert.equal(queryArgs.sort,'asc');assert.equal(queryArgs.offset,0);await commerce.click({dataset:{commerce:'export-orders'}});assert.equal(exportArgs.sort,'asc');
await commerce.change({name:'orderSort',value:'desc'});assert.equal(queryArgs.sort,'desc');console.log('PASS: cloud creation order sorting resets pagination and follows CSV export');
