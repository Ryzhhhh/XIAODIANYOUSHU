import {build} from 'esbuild';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateConfig} from '../apps/merchant/cloud-service.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export async function publicConfig(env=process.env){
  // Explicit allowlist: never serialize process.env or a complete dotenv file.
  const values={};
  try{
    const content=await readFile(path.join(root,'.env.local'),'utf8');
    for(const line of content.split(/\r?\n/)){
      const match=line.match(/^(PUBLIC_SUPABASE_URL|PUBLIC_SUPABASE_PUBLISHABLE_KEY|PUBLIC_MERCHANT_MODE|PUBLIC_MERCHANT_DIAGNOSTICS)\s*=\s*(.*?)\s*$/);
      if(match)values[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');
    }
  }catch(e){if(e.code!=='ENOENT')throw e;}
  const config={url:env.PUBLIC_SUPABASE_URL??values.PUBLIC_SUPABASE_URL??'',
    publishableKey:env.PUBLIC_SUPABASE_PUBLISHABLE_KEY??values.PUBLIC_SUPABASE_PUBLISHABLE_KEY??''};
  const safe=validateConfig(config);
  const mode=env.PUBLIC_MERCHANT_MODE??values.PUBLIC_MERCHANT_MODE??(safe?'cloud':'demo');
  if(!['cloud','demo'].includes(mode))throw new Error('PUBLIC_MERCHANT_MODE must be cloud or demo');
  const diagnostics=(env.PUBLIC_MERCHANT_DIAGNOSTICS??values.PUBLIC_MERCHANT_DIAGNOSTICS??'false')==='true';
  return {...safe,mode,diagnostics};
}
export async function prepareCloudAssets(){
  const pub=path.join(root,'apps/merchant/public');
  await mkdir(path.join(pub,'vendor'),{recursive:true});
  await build({entryPoints:[path.join(root,'apps/merchant/cloud-service.mjs')],
    outfile:path.join(pub,'vendor/merchant-cloud.js'),bundle:true,format:'iife',globalName:'MerchantCloud',
    platform:'browser',target:['es2022'],minify:true,legalComments:'eof'});
  await writeFile(path.join(pub,'cloud-config.js'),'window.MERCHANT_CLOUD_CONFIG='+JSON.stringify(await publicConfig())+';\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url))await prepareCloudAssets();
