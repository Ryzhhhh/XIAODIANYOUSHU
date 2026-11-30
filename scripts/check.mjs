import {readdir,readFile,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {prepareCloudAssets} from './cloud-assets.mjs';
await prepareCloudAssets();
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function run(args,cwd=root){const r=spawnSync(process.execPath,args,{cwd,stdio:'inherit'});if(r.status!==0)process.exit(r.status||1)}
async function walk(dir){const out=[];for(const f of await readdir(dir,{withFileTypes:true})){const full=path.join(dir,f.name);if(f.isDirectory())out.push(...await walk(full));else out.push(full)}return out}
for(const app of ['merchant']){
 const dir=path.join(root,'apps',app),pub=path.join(dir,'public');
 const files=await walk(pub);for(const f of files)if(f.endsWith('.js'))run(['--check',f]);
 const html=await readFile(path.join(pub,'index.html'),'utf8');
 for(const match of html.matchAll(/(?:src|href)="([^"#]+)"/g))if(!/^(?:https?:|data:)/.test(match[1]))await stat(path.resolve(pub,match[1].split(/[?#]/)[0]));
 run(['check.cjs'],dir);if(app==='merchant')run(['account-check.cjs'],dir);
 if(app==='merchant')run(['marketing-cloud-check.cjs'],dir);
 if(app==='merchant')run(['cloud-check.mjs'],dir);
 if(app==='merchant')run(['registration-check.mjs'],dir);
 if(app==='merchant')run(['cloud-ui-check.mjs'],dir);
 if(app==='merchant')run(['cloud-commerce-check.mjs'],dir);
 if(app==='merchant')run(['cloud-features-check.mjs'],dir);
}
run(['scripts/business-backup-check.mjs']);
console.log('PASS: website and merchant entrypoint, script syntax, referenced entry assets and business logic checks');
