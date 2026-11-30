import assert from 'node:assert/strict';
import {validateBackup,restoreSQL,tables} from './business-backup.mjs';
const shop='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',pid='cccccccc-cccc-4ccc-8ccc-cccccccccccc',oid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const b={schema_version:2,shop:{id:shop,owner_id:owner,name:'恢复测试店'},profile:{id:owner},tables:Object.fromEntries(tables.map(k=>[k,[]])),request_receipts:[]};
b.tables.products=[{id:pid,shop_id:shop,kind:'standard'}];b.tables.orders=[{id:oid,shop_id:shop,total_cents:3600,paid_cents:1000}];b.tables.order_items=[{id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',shop_id:shop,order_id:oid,product_id:pid,quantity:2,unit_price_cents:1800,line_total_cents:3600}];
assert.equal(validateBackup(b).counts.orders,1);
const sql=restoreSQL(b,{verifyName:'恢复测试店'});assert(sql.endsWith('rollback;\n'));assert(sql.includes('Restored value mismatch'));assert(sql.includes("attgenerated=''"),'database-generated amounts must be recomputed, not inserted');assert(!sql.includes('delete from auth.'));assert(!sql.includes('delete from storage.'));
const recovery=restoreSQL(b,{commit:true});assert(recovery.includes('Target business tables must be empty'));assert(!recovery.includes('delete from public.'));assert(recovery.endsWith('commit;\n'));
assert.throws(()=>restoreSQL(b,{verifyName:'恢复测试店',commit:true}));assert.throws(()=>restoreSQL(b,{verifyName:'另一个店'}));
for(const mutate of [x=>x.tables.products[0].shop_id=owner,x=>x.tables.order_items[0].unit_price_cents=2200,x=>x.tables.products=[],x=>x.tables.orders.push({...x.tables.orders[0]}),x=>x.request_receipts.push({shop_id:owner}),x=>x.profile.id=shop]){const x=structuredClone(b);mutate(x);assert.throws(()=>validateBackup(x));}
const injection=structuredClone(b);injection.shop.name="恢复测试店 $restore$ ' ; drop table public.orders; --";
const safe=restoreSQL(injection);assert(!safe.includes('do $restore$'));assert(safe.includes("'' ; drop table public.orders; --"));
console.log('PASS: backup tenant/reference/cents validation, non-overwriting restore, rollback-only rehearsal and SQL delimiter injection defense');
