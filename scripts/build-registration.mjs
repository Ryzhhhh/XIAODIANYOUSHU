import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
await mkdir(path.join(root,'.generated'),{recursive:true});
await build({entryPoints:[path.join(root,'supabase/functions/merchant-register/index.ts')],bundle:true,format:'esm',platform:'neutral',external:['npm:*'],outfile:path.join(root,'.generated/merchant-register.ts')});
console.log('Prepared server-only deploy source: .generated/merchant-register.ts (never part of the Pages build).');
