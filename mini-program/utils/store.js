(function(){
/* Pure domain model shared by the web preview and the WeChat Mini Program. */
const products=[
{id:'scone',name:'经典原味司康',en:'THE ORIGINAL SCONE',tag:'招牌推荐',category:'司康',price:1200,stock:40,unit:'枚',desc:'外酥内松，咬开是黄油与麦香。简单的原味，是我们每天认真烘焙的起点。',ingredients:'低筋面粉、黄油、牛奶、鸡蛋、糖',allergens:'含小麦、乳制品、鸡蛋',storage:'建议取货当日享用；保存及复热请咨询店主。'},
{id:'berry',name:'蔓越莓司康',en:'CRANBERRY SCONE',tag:'人气口味',category:'司康',price:1500,stock:24,unit:'枚',desc:'酸甜蔓越莓揉进奶香面团，烤出细碎的酥边。配一杯热茶，刚刚好。',ingredients:'低筋面粉、黄油、牛奶、鸡蛋、糖、蔓越莓干',allergens:'含小麦、乳制品、鸡蛋',storage:'建议取货当日享用；保存及复热请咨询店主。'},
{id:'matcha',name:'抹茶白巧司康',en:'MATCHA & WHITE CHOCOLATE',tag:'本期限定',category:'司康',price:1600,stock:18,unit:'枚',desc:'温润茶香与白巧的甜相遇，留一点微苦，也留一点余韵。',ingredients:'低筋面粉、黄油、牛奶、鸡蛋、糖、抹茶粉、白巧克力',allergens:'含小麦、乳制品、鸡蛋；白巧原料可能含大豆',storage:'建议取货当日享用；保存及复热请咨询店主。'},
{id:'box',name:'四枚混合礼盒',en:'A LITTLE BOX OF JOY',tag:'分享心意',category:'礼盒',price:5800,stock:12,unit:'盒',desc:'经典原味两枚、蔓越莓两枚，装进一盒小小的心意。附一张空白祝福卡。',ingredients:'原味司康 ×2，蔓越莓司康 ×2；礼盒 ×1',allergens:'含小麦、乳制品、鸡蛋',storage:'建议取货当日享用；保存及复热请咨询店主。'},
{id:'cake',name:'焦糖巴斯克',en:'BASQUE CHEESECAKE',tag:'六寸分享装',category:'蛋糕',price:9800,stock:6,unit:'个',desc:'焦香的表层，绵密的奶酪内里。慢慢烤好，等你来分享。',ingredients:'奶油奶酪、淡奶油、鸡蛋、糖',allergens:'含乳制品、鸡蛋；制作环境使用小麦和坚果',storage:'需冷藏；取货时请向店主确认保存方式和食用期限。'},
{id:'cookie',name:'黄油巧克力曲奇',en:'BUTTER CHOCOLATE COOKIES',tag:'下期再见',category:'饼干',price:2800,stock:0,unit:'袋',desc:'黄油香气与巧克力碎，是下午茶的老朋友。',ingredients:'面粉、黄油、鸡蛋、糖、巧克力',allergens:'含小麦、乳制品、鸡蛋；可能含大豆',storage:'请按包装说明保存。'}];
const shop={name:'麦间烘焙工作室',address:'梧桐路 16 号 · 麦间工作室',phone:'13800000000',notice:'本期为自提预订，提交后需商家确认。',description:'小批量手作 · 为每一口认真烘焙'};
function dates(now){let base=now?new Date(now):new Date();let result=[];for(let i=1;i<=3;i++){let d=new Date(base.getFullYear(),base.getMonth(),base.getDate()+i);let v=[d.getFullYear(),('0'+(d.getMonth()+1)).slice(-2),('0'+d.getDate()).slice(-2)].join('-');result.push({value:v,label:(d.getMonth()+1)+'月'+d.getDate()+'日',week:['周日','周一','周二','周三','周四','周五','周六'][d.getDay()],short:i===1?'明天':i===2?'后天':'第三天'})}return result}
const slots=['10:00–12:00','14:00–16:00','16:00–18:00'];
function fresh(){return{cart:{},date:dates()[0].value,orders:[],customer:{name:'',phone:''}}}function money(c){return'¥'+(c/100).toFixed(c%100?2:0)}function p(id){return products.find(x=>x.id===id)}
function reserved(s,id,date){return s.orders.filter(o=>o.date===date&&o.status!=='cancelled').reduce((n,o)=>n+o.items.filter(i=>i.id===id).reduce((a,i)=>a+i.qty,0),0)}
function available(s,id,date){let item=p(id);return item?Math.max(0,item.stock-reserved(s,id,date||s.date)):0}
function rows(s){return Object.keys(s.cart).filter(id=>p(id)&&s.cart[id]>0).map(id=>Object.assign({},p(id),{qty:s.cart[id],subtotal:p(id).price*s.cart[id]}))}function count(s){return rows(s).reduce((n,i)=>n+i.qty,0)}function total(s){return rows(s).reduce((n,i)=>n+i.subtotal,0)}
function change(s,id,delta){if(!p(id)||!Number.isInteger(delta))return'商品无效';let n=(s.cart[id]||0)+delta;if(n<0)return'';if(n>available(s,id))return'已达到当日可预订数量';if(n===0)delete s.cart[id];else s.cart[id]=n;return''}
function validate(s,f){if(!rows(s).length)return'请先选择商品';if(!f.name||!f.name.trim())return'请填写取货人称呼';if(!/^1\d{10}$/.test(f.phone||''))return'请填写 11 位手机号';if(!dates().some(d=>d.value===s.date))return'请选择有效的取货日期';if(!slots.includes(f.slot))return'请选择取货时段';if(f.slot===slots[2])return'该时段已约满，请选择其他时段';if(!f.agree)return'请阅读并同意预订须知';if(rows(s).some(i=>i.qty>available(s,i.id)))return'部分商品数量超过当日余量，请调整购物车';return''}
function submit(s,f){let error=validate(s,f);if(error)return{error};let o={id:'MX'+Date.now().toString(36).toUpperCase()+Math.random().toString(36).slice(2,5).toUpperCase(),date:s.date,slot:f.slot,name:f.name.trim(),phone:f.phone,note:(f.note||'').trim(),items:rows(s).map(i=>({id:i.id,name:i.name,qty:i.qty,price:i.price,unit:i.unit})),total:total(s),status:'pending',createdAt:new Date().toISOString(),code:Math.random().toString().slice(2,6)};s.orders.unshift(o);s.customer={name:o.name,phone:o.phone};s.cart={};return{order:o}}
function cancel(s,id){let o=s.orders.find(x=>x.id===id);if(!o||o.status!=='pending')return'当前订单无法取消';o.status='cancelled';return''}
module.exports={products,shop,dates,slots,fresh,money,p,available,rows,count,total,change,validate,submit,cancel};

})();
