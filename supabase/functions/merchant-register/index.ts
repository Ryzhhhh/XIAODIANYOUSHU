import {createClient} from 'npm:@supabase/supabase-js@2.119.2';
import {registrationHandler} from './handler.mjs';
// Supabase injects these server-only variables; never copy their values into
// source, a browser, logs, or the public Pages build.
const url=Deno.env.get('SUPABASE_URL');
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if(!url||!secret)throw new Error('Server auth configuration unavailable');
const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false},
  global:{fetch:(url,init={})=>fetch(url,{...init,signal:AbortSignal.timeout(15000)})}});
const productionOrigin=Deno.env.get('MERCHANT_PRODUCTION_ORIGIN')||'https://work.xiaodianyoushu.com';
if(!['https://work.xiaodianyoushu.com','https://xiaodianyoushu.pages.dev'].includes(productionOrigin))throw new Error('Unsupported production origin');
const anon=Deno.env.get('SUPABASE_ANON_KEY');
if(!anon)throw new Error('Public auth configuration unavailable');
const authClient=()=>createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(url,init={})=>fetch(url,{...init,signal:AbortSignal.timeout(15000)})}});
Deno.serve(registrationHandler({admin,authClient,ipSalt:secret,productionOrigin}));

export {};
