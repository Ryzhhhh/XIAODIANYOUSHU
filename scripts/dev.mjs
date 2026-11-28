import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const built=process.argv.includes('--built'),port=Number(process.env.PORT||5173);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ttf':'font/ttf','.woff2':'font/woff2','.md':'text/plain; charset=utf-8'};
const server=http.createServer(async(req,res)=>{
 try{
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'});res.end();return}
  let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname)}catch{res.writeHead(400);res.end('Bad request');return}
  if(pathname==='/customer'){res.writeHead(301,{Location:'/customer/'});res.end();return}
  const customer=pathname.startsWith('/customer/');
  const base=built?path.join(root,'build'):path.join(root,'apps',customer?'customer':'merchant','public');
  const relative=built?pathname.slice(1):customer?pathname.slice('/customer/'.length):pathname.slice(1);
  let file=path.resolve(base,relative||'index.html');
  if(file!==base&&!file.startsWith(base+path.sep)){res.writeHead(403);res.end('Forbidden');return}
  if((await stat(file)).isDirectory())file=path.join(file,'index.html');
  const body=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:body);
 }catch(e){res.writeHead(e.code==='ENOENT'?404:500);res.end(e.code==='ENOENT'?'Not found':'Unable to load file')}
});
server.on('error',e=>{console.error(e.message);process.exitCode=1});
server.listen(port,'127.0.0.1',()=>console.log(`Local frontend: http://127.0.0.1:${port}\nMerchant: http://127.0.0.1:${port}/#dashboard\nCustomer: http://127.0.0.1:${port}/customer/`));
