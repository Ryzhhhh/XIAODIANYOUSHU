import {cp,mkdir,rm,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dest=path.join(root,'build');
await rm(dest,{recursive:true,force:true});await mkdir(dest,{recursive:true});
await cp(path.join(root,'apps/merchant/public'),dest,{recursive:true});
await writeFile(path.join(dest,'_headers'),'/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n');
console.log('Built frontend: build/ (website + merchant). No backend is included.');
