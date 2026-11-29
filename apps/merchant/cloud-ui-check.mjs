import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

// Reproduce the official SDK's reload sequence: SIGNED_IN during recovery,
// followed by INITIAL_SESSION, before restore() returns the current workspace.
const app={innerHTML:'',addEventListener(){},querySelectorAll(){return [];},querySelector(){return null;}};
let notify;
const workspace={user:{id:'test-owner'},shop:{id:'test-shop',name:'云端恢复测试店',contact_name:'店铺联系人',
  pickup_location:'测试自提点',industry:'烘焙'},profile:{display_name:'测试店长'},access:{tier:'plus'}};
const context={
  window:{MERCHANT_CLOUD_CONFIG:{configured:true}},sessionStorage:{},
  document:{getElementById:()=>app,body:{dataset:{}},querySelector(){return null;}},
  page:'cloud-workspace',render(){},icon:()=>'',esc:v=>String(v??''),closeModal(){},mLogo:()=>'<button>小店有数</button>',
  heading:(title,subtitle,action)=>`<h1>${title}</h1>${subtitle}${action}`,
  location:{hash:'#cloud-workspace'},queueMicrotask,
  MerchantCloud:{
    friendlyError:()=> '连接失败',
    createMerchantService(config,options){notify=options.onSessionChange;return {
      async dashboard(){return {recent:[],today:[],pending:0};},async production(){return {preview:{rows:[],missing_recipes:[],totals:{demand:0}}};},
      async restore(){
        notify({event:'SIGNED_IN',userId:'test-owner'});
        notify({event:'INITIAL_SESSION',userId:'test-owner'});
        return workspace;
      }
    };}
  }
};
vm.createContext(context);
vm.runInContext(await readFile(new URL('./public/cloud-ui.js',import.meta.url),'utf8'),context);
await new Promise(resolve=>setImmediate(resolve));
assert(app.innerHTML.includes('云端恢复测试店'),'reload must restore tenant data, not discard the recovery result');
assert(app.innerHTML.includes('shell cloud-shell'),'cloud data uses the approved merchant shell');
assert(app.innerHTML.includes('制作概览')&&app.innerHTML.includes('最近订单'),'dashboard restores the overview cards');
assert(!app.innerHTML.includes('data-cloud-form="login"'),'stored session must not fall back to login');
notify({event:'SIGNED_OUT',userId:null});
assert(app.innerHTML.includes('data-cloud-form="login"'));
assert(!app.innerHTML.includes('云端恢复测试店'),'logout must immediately remove tenant data');
console.log('PASS: recovered SIGNED_IN/INITIAL_SESSION does not invalidate startup, signed-out callback clears rendered tenant data');
