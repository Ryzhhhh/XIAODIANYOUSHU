import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
export const tables=['products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'];
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const requireThat=(ok,message)=>{if(!ok)throw Error(message);};
export function validateBackup(b){
  requireThat(b&&[1,2].includes(b.schema_version)&&uuid(b.shop?.id)&&uuid(b.shop?.owner_id),'Unsupported backup or shop identity');
  requireThat(b.profile?.id===b.shop.owner_id,'Profile/owner mismatch');
  requireThat(b.tables&&Object.keys(b.tables).length===tables.length&&tables.every(t=>Array.isArray(b.tables[t])),'Missing or unexpected business tables');
  const s=b.shop.id,t=b.tables;
  for(const name of tables){
    const seen=new Set();
    for(const row of t[name]){
      requireThat(row&&row.shop_id===s,'Cross-shop row in '+name);
      const keys={recipe_ingredients:['product_id','position'],product_components:['gift_id','component_id'],production_adjustments:['production_date','product_id'],material_checks:['production_date','kind','material_name']}[name]||['id'];
      const key=JSON.stringify(keys.map(k=>row[k]));requireThat(!seen.has(key),'Duplicate key in '+name);seen.add(key);
      if(keys.includes('id'))requireThat(uuid(row.id),'Invalid ID in '+name);
      for(const [key,value] of Object.entries(row))requireThat(!/password|access_token|refresh_token|service_role/i.test(key),'Secret field in backup');
    }
  }
  const products=new Map(t.products.map(r=>[r.id,r])),orders=new Map(t.orders.map(r=>[r.id,r]));
  for(const r of t.recipe_ingredients)requireThat(products.has(r.product_id),'Missing recipe product');
  for(const r of t.product_components)requireThat(products.get(r.gift_id)?.kind==='gift'&&products.get(r.component_id)?.kind==='standard','Invalid gift references');
  const totals=new Map();
  for(const r of t.order_items){
    requireThat(orders.has(r.order_id)&&products.has(r.product_id),'Missing order/item reference');
    requireThat(Number.isSafeInteger(r.quantity)&&r.quantity>0&&Number.isSafeInteger(r.unit_price_cents)&&r.unit_price_cents>=0&&r.line_total_cents===r.quantity*r.unit_price_cents,'Invalid frozen order amount');
    totals.set(r.order_id,(totals.get(r.order_id)||0)+r.line_total_cents);
  }
  for(const r of t.orders)requireThat(totals.get(r.id)===r.total_cents&&Number.isSafeInteger(r.total_cents)&&Number.isSafeInteger(r.paid_cents)&&r.paid_cents>=0&&r.paid_cents<=r.total_cents,'Order amount mismatch');
  for(const r of t.order_events)requireThat(orders.has(r.order_id)&&(!r.actor_id||r.actor_id===b.shop.owner_id),'Invalid order history reference');
  for(const r of t.production_plans)requireThat(r.created_by===b.shop.owner_id,'Invalid plan owner');
  for(const r of t.production_adjustments)requireThat(products.has(r.product_id),'Missing adjusted product');
  if(b.schema_version===2){
    requireThat(Array.isArray(b.request_receipts),'Missing mutation receipts');const seen=new Set();
    for(const r of b.request_receipts){requireThat(r.shop_id===s&&uuid(r.request_id)&&!seen.has(r.request_id)&&['save_product','save_order','change_order_status','set_production_quantity','generate_production_plan','save_material_check'].includes(r.operation),'Invalid mutation receipt');seen.add(r.request_id);}
  }
  return {shopId:s,ownerId:b.shop.owner_id,counts:Object.fromEntries(tables.map(k=>[k,t[k].length])),receipts:b.request_receipts?.length||0};
}
const literal=v=>"'"+String(v).replaceAll("'","''")+"'";
export function restoreSQL(backup,{verifyName='',commit=false}={}){
  const info=validateBackup(backup),s=literal(info.shopId),owner=literal(info.ownerId);
  requireThat(!verifyName||!commit,'A rehearsal can never commit');
  requireThat(!verifyName||verifyName===backup.shop.name&&/验收|测试|acceptance|test/i.test(verifyName),'Rehearsal requires an explicitly named test shop');
  const payload=literal(JSON.stringify(backup));
  let tag='$restore$';while(payload.includes(tag))tag='$restore_'+randomUUID().replaceAll('-','')+'$';
  const order=[...tables],deletion=[...order].reverse();
  const rowsFor=t=>`b->'tables'->${literal(t)}`;
  let sql=`-- ADMIN ONLY. Business records only; existing Auth, shop/profile, subscription and original Storage files are not recreated.\n-- Default ends in ROLLBACK. Empty-shop restoration refuses to overwrite records.\nbegin;\nset local standard_conforming_strings=on;\nset local lock_timeout='5s';\nset local statement_timeout='60s';\ncreate temporary table xdys_restore_result(table_name text,row_count bigint) on commit drop;\ndo ${tag}\ndeclare b jsonb:=${payload}::jsonb; target public.shops%rowtype; n bigint; cols text; r jsonb;\nbegin\nselect * into strict target from public.shops where id=${s}::uuid for update;\nif target.owner_id<>${owner}::uuid then raise exception 'Restore owner mismatch'; end if;\n`;
  if(verifyName){
    sql+=`if target.name<>${literal(verifyName)} then raise exception 'Test shop name mismatch'; end if;\n`;
    for(const t of deletion)sql+=`delete from public.${t} where shop_id=${s}::uuid;\n`;
    if(backup.schema_version===2)sql+=`delete from private.mutation_requests where shop_id=${s}::uuid;\n`;
  }else{
    for(const t of order)sql+=`if exists(select 1 from public.${t} where shop_id=${s}::uuid) then raise exception 'Target business tables must be empty'; end if;\n`;
    sql+=`if exists(select 1 from private.mutation_requests where shop_id=${s}::uuid) then raise exception 'Target receipts must be empty'; end if;\n`;
  }
  for(const t of order){
    sql+=`select string_agg(quote_ident(attname),',' order by attnum) into cols from pg_attribute where attrelid='public.${t}'::regclass and attnum>0 and not attisdropped and attgenerated='';\nexecute format('insert into public.${t} (%s) select %s from jsonb_populate_recordset(null::public.${t},$1)',cols,cols) using ${rowsFor(t)};\n`;
    sql+=`select count(*) into n from public.${t} where shop_id=${s}::uuid;\nif n<>jsonb_array_length(${rowsFor(t)}) then raise exception 'Row count mismatch: ${t}'; end if;\n`;
    // Compare complete records, including timestamps, frozen cents and plan JSON.
    sql+=`if exists(select 1 from (select to_jsonb(x) as row from public.${t} x where shop_id=${s}::uuid except select value from jsonb_array_elements(${rowsFor(t)})) differences) then raise exception 'Restored value mismatch: ${t}'; end if;\ninsert into xdys_restore_result values('${t}',n);\n`;
  }
  if(backup.schema_version===2){
    sql+=`insert into private.mutation_requests select * from jsonb_populate_recordset(null::private.mutation_requests,b->'request_receipts');\nselect count(*) into n from private.mutation_requests where shop_id=${s}::uuid;\nif n<>jsonb_array_length(b->'request_receipts') then raise exception 'Receipt count mismatch'; end if;\nif exists(select 1 from (select to_jsonb(x) as row from private.mutation_requests x where shop_id=${s}::uuid except select value from jsonb_array_elements(b->'request_receipts')) differences) then raise exception 'Receipt value mismatch'; end if;\ninsert into xdys_restore_result values('request_receipts',n);\n`;
  }
  sql+=`end ${tag};\nselect 'PASS: restored rows match backup exactly' as result,* from xdys_restore_result;\n${commit?'commit':'rollback'};\n`;
  return sql;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,output,...args]=process.argv.slice(2);if(!input||!output)throw Error('Usage: node scripts/business-backup.mjs backup.json output.sql [--verify-shop-name=测试店名] [--commit-empty-shop]');
  requireThat(args.every(a=>a.startsWith('--verify-shop-name=')||a==='--commit-empty-shop'),'Unknown option');
  const text=await readFile(input,'utf8');requireThat(Buffer.byteLength(text)<=50*1024*1024,'Backup exceeds 50MB; use operator database backup workflow');
  const backup=JSON.parse(text);const report=validateBackup(backup);
  const sql=restoreSQL(backup,{verifyName:args.find(a=>a.startsWith('--verify-shop-name='))?.slice(19)||'',commit:args.includes('--commit-empty-shop')});
  await writeFile(output,sql,{mode:0o600,flag:'wx'});console.log(JSON.stringify({validated:true,counts:report.counts,receipts:report.receipts,commits:args.includes('--commit-empty-shop')}));
}
