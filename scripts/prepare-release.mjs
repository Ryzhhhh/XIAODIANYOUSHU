// Prepare a reviewable production candidate only. Does not change tracked config,
// deploy a function, merge a branch, change visibility, or publish a site.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateConfig} from '../apps/merchant/cloud-service.mjs';
const text=await readFile(new URL('../wrangler.toml',import.meta.url),'utf8');
const value=name=>text.match(new RegExp('^'+name+' = "([^"\\n]+)"','m'))?.[1];
const config=validateConfig({url:value('PUBLIC_SUPABASE_URL'),publishableKey:value('PUBLIC_SUPABASE_PUBLISHABLE_KEY')});
if(!config)throw Error('Missing reviewed Supabase connection');
const vars=`[vars]\nPUBLIC_SUPABASE_URL = "${config.url}"\nPUBLIC_SUPABASE_PUBLISHABLE_KEY = "${config.publishableKey}"\nPUBLIC_MERCHANT_MODE = "cloud"\nPUBLIC_MERCHANT_DIAGNOSTICS = "false"\n\n`;
const candidate=text.replace('[env.preview.vars]',vars+'[env.preview.vars]');
const dir=new URL('../.generated/',import.meta.url);await mkdir(dir,{recursive:true});
await writeFile(new URL('wrangler.production.toml',dir),candidate);
console.log('Prepared .generated/wrangler.production.toml for review only. Production would share the current Supabase project with preview. Nothing published.');
