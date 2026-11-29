import {createClient} from 'npm:@supabase/supabase-js@2.119.2';
import {registrationHandler} from './handler.mjs';
// Supabase injects these server-only variables; never copy their values into
// source, a browser, logs, or the public Pages build.
const url=Deno.env.get('SUPABASE_URL');
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if(!url||!secret)throw new Error('Server auth configuration unavailable');
const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false},
  global:{fetch:(url,init={})=>fetch(url,{...init,signal:AbortSignal.timeout(15000)})}});
Deno.serve(registrationHandler({admin,ipSalt:secret}));

export {};
