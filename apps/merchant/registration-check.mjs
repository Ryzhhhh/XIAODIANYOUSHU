import assert from 'node:assert/strict';
import {normalizeUsername,usernameEmail,validateRegistrationPassword} from '../../supabase/functions/merchant-register/identity.mjs';
import {registrationHandler} from '../../supabase/functions/merchant-register/handler.mjs';
assert.equal(normalizeUsername('  Ｓｈｏｐ_123  '),'shop_123');
assert.equal(await usernameEmail('Shop_123'),await usernameEmail('shop_123'));
assert.notEqual(await usernameEmail('测试店长甲'),await usernameEmail('测试店长乙'));
assert.equal((await usernameEmail('shop_123')).split('@')[0].length,64);
for(const value of ['a','admin','x@y.com','has space','abc<script>'])assert.throws(()=>normalizeUsername(value));
for(const value of ['short1','abcdefghijkl','123456789012', 'x1'.repeat(37),'中文密码测试abc123'])assert.throws(()=>validateRegistrationPassword(value));
let created=[],limits=[],allowed=true,adminError=null;
const admin={rpc:async(name,args)=>{limits.push([name,args]);return {data:allowed,error:null};},auth:{admin:{createUser:async payload=>{created.push(payload);return {data:{user:adminError?null:{id:'test-user'}},error:adminError};}}}};
const handle=registrationHandler({admin,ipSalt:'unit-test-salt-not-a-credential'});
const request=(body,origin='http://127.0.0.1:5174')=>new Request('https://project.example/functions/v1/merchant-register',{method:'POST',headers:{origin,'content-type':'application/json','x-forwarded-for':'192.0.2.1'},body:JSON.stringify(body)});
const input={username:'test_shop',password:'TestOnlyPassword123',acknowledgeNoRecovery:true,app_metadata:{role:'service_role',account_type:'admin'}};
assert.equal((await handle(request(input,'https://untrusted.example'))).status,403);
assert.equal((await handle(request({...input,acknowledgeNoRecovery:false}))).status,400);
assert.equal((await handle(request({...input,password:'short'}))).status,400);
assert.equal(created.length,0);
let response=await handle(request(input));assert.equal(response.status,201);
assert.equal(created[0].app_metadata.account_type,'username');assert.equal(created[0].app_metadata.role,undefined,'caller cannot supply privileged app metadata');assert.equal(created[0].email,await usernameEmail(input.username));
assert.equal(created[0].email_confirm,true,'only the reserved internal identity is activated, not a real contact email');
assert(!JSON.stringify(limits).includes('192.0.2.1'));assert(!JSON.stringify(limits).includes(input.password));
assert(!JSON.stringify(await response.json()).includes(input.password));
allowed=false;assert.equal((await handle(request(input))).status,429);assert.equal(created.length,1,'limiter denies before creating any account');
allowed=true;adminError={code:'email_exists',status:422,message:'private admin diagnostic'};response=await handle(request(input));assert.equal(response.status,409);assert(!JSON.stringify(await response.json()).includes('diagnostic'));
response=await handle(new Request('https://project.example',{method:'POST',headers:{origin:'http://127.0.0.1:5174','content-type':'application/json'},body:'x'.repeat(4097)}));assert.equal(response.status,400);
console.log('PASS: username normalization, stable reserved identity, password rules, origin/body validation, server-only rate limit, safe registration errors');

{
 const prodOptions=()=>new Request('https://project.example',{method:'OPTIONS',headers:{origin:'https://xiaodianyoushu.pages.dev'}});
 assert.equal((await handle(prodOptions())).status,403,'production registration remains closed until explicitly configured');
 const release=registrationHandler({admin,ipSalt:'test-only',productionOrigin:'https://xiaodianyoushu.pages.dev'});
 assert.equal((await release(prodOptions())).status,204);
 assert.equal((await release(new Request('https://project.example',{method:'OPTIONS',headers:{origin:'https://xiaodianyoushu.pages.dev.evil.example'}}))).status,403);
}
