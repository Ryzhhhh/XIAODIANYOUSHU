import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {moneyToCents,validateUpload} from './cloud-service.mjs';
const png=new Blob([new Uint8Array([137,80,78,71,13,10,26,10,0,0])],{type:'image/png'});
assert.equal(await validateUpload(png),'png');
assert.equal(await validateUpload(new Blob(['%PDF-1.4\n'],{type:'application/pdf'}),true),'pdf');
for(const file of [new Blob(['<html>'],{type:'image/png'}),new Blob([],{type:'image/png'}),new Blob([new Uint8Array(1048577)],{type:'image/png'}),new Blob(['<svg/>'],{type:'image/svg+xml'})])await assert.rejects(validateUpload(file));
await assert.rejects(validateUpload(png,true));

const nodes={},context={window:{},MerchantCloud:{moneyToCents},structuredClone,location:{hash:''},
  localStorage:{getItem:()=>null},document:{querySelector:s=>nodes[s]??={innerHTML:'',textContent:''}},
  setTimeout(){},clearTimeout(){},FormData,console};
context.window.addEventListener=()=>{};
vm.createContext(context);vm.runInContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),context);
vm.runInContext(await readFile(new URL('./public/cloud-transfer.js',import.meta.url),'utf8'),context);
const transfer=context.window.MerchantTransfer,parse=s=>vm.runInContext('parseCSV('+JSON.stringify(s)+')',context);
const header=['外部订单号','客户','产品','数量','制作日期','交付日期','时间','交付方式'];
const line=['EXT-001','顾客','测试商品',2,'2026-11-29','2026-11-29','14:00','自提'];
const products=[{id:'p1',name:'测试商品',archived:false}];
const parsed=transfer.parseImport(transfer.csv([header,line,line]),products,parse);
assert.equal(parsed.length,1);assert.equal(parsed[0].order.items[0].quantity,4);assert.equal(parsed[0].order.confirmed,false);
assert(transfer.csv([['=HYPERLINK("bad")','+123','@SUM(A1)']]).includes("'=HYPERLINK"),'CSV formula cells must be escaped');
assert.throws(()=>transfer.parseImport(transfer.csv([header,[...line.slice(0,4),'2026-02-30',...line.slice(5)]]),products,parse));
assert.throws(()=>transfer.parseImport(transfer.csv([header,line]),[],parse));
assert.throws(()=>transfer.parseImport(transfer.csv([header,line,[line[0],'另一个顾客',...line.slice(2)]]),products,parse));

const row={product_id:'p1',name:'测试商品',need:3,made:6,batch_yield:6,whole_batch:true,surplus:3,recipe:[],sources:[]};
const data={rows:[row],orders:[],missing_recipes:[],totals:{order_count:1,demand:3,production:6},fingerprint:'trusted-fingerprint'};
const preview={preview:data,latest_plan:{revision:2},adjustments:[],changed:false};
const calls=[];let epoch=1;
context.esc=v=>String(v??'');context.queueMicrotask=queueMicrotask;
vm.runInContext(await readFile(new URL('./public/cloud-production.js',import.meta.url),'utf8'),context);
const api={production:async()=>preview,plans:async()=>[],materials:async()=>({rows:[],fingerprint:'trusted-fingerprint'}),
  generatePlan:async(...args)=>calls.push(args),pendingLocal:()=>null};
const plan=context.window.createCloudProduction({service:()=>api,workspace:()=>({shop:{id:'shop-a'},access:{tier:'plus'}}),
  epoch:()=>epoch,message(){},run:async fn=>fn()});
await plan.load();const html=plan.view('cloud-production');
assert(html.includes('min="0" max="100000000" step="6"'),'whole batches use a zero-based HTML step so 6 is valid when demand is 3');
await plan.click({dataset:{production:'generate'}});
assert.equal(calls[0][2].preview.fingerprint,'trusted-fingerprint');assert.equal(calls[0][2].latest_plan.revision,2);
plan.reset();
console.log('PASS: upload size/MIME/signature validation, CSV formula defense, grouped import validation, actual calendar dates, batch input step and server plan fingerprint/revision forwarding');
