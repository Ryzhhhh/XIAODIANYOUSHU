// Explicit development-preview diagnostics: uses the signed-in user and never extracts tokens.
window.createCloudQA=function(ctx){
  if(!['127.0.0.1','localhost'].includes(location.hostname)&&window.MERCHANT_CLOUD_CONFIG?.diagnostics!==true)return null;
  let result=null;
  function reset(){result=null;}
  function view(){const w=ctx.workspace();return `<section class="card cardbody"><h2>开发环境权限验证</h2><p class="cloud-auth-note">仅用于两个受控测试账号。请填写另一个测试店铺 ID；不要使用真实商家的资料。</p><label class="field">当前测试店铺 ID<input readonly value="${esc(w.shop.id)}"></label><label class="field">当前店铺标志路径<input readonly value="${esc(w.shop.logo_path||'')}"></label><form data-qa-form><label class="field">另一个测试店铺 ID<input name="shop" required pattern="[0-9a-f-]{36}" placeholder="另一个受控测试店铺的 UUID"></label><label class="field">另一个店铺的文件路径（选填）<input name="path" placeholder="填写已上传的私有文件路径，不含网址和 token"></label><label class="field">文件存储桶<select name="bucket"><option>merchant-images</option><option>merchant-avatars</option><option>merchant-documents</option></select></label><button class="btn primary">运行隔离验证</button></form>${result?`<ul class="cloud-events"><li>其他店铺行数：${result.shopRows}</li><li>其他店铺商品行数：${result.productRows}</li><li>其他店铺订单行数：${result.orderRows}</li><li>其他店铺接口：${result.accessDenied?'已拒绝':'未通过'}</li><li>其他店铺写入：${result.writeDenied?'已拒绝':'未通过'}</li><li>其他店铺文件签名：${result.fileDenied===null?'未测试':result.fileDenied?'已拒绝':'未通过'}</li></ul><p role="status">${result.shopRows===0&&result.productRows===0&&result.orderRows===0&&result.accessDenied&&result.writeDenied&&result.fileDenied!==false?'隔离验证通过':'隔离验证未通过，请停止发布并检查权限。'}</p>`:''}</section>`;}
  async function submit(form){const data=new FormData(form),ticket=ctx.epoch();await ctx.run(async()=>{
    const report=await ctx.service().isolationProbe(String(data.get('shop')).trim(),{bucket:String(data.get('bucket')),path:String(data.get('path')).trim()});
    if(ticket===ctx.epoch())result=report;
  });}
  return {reset,view,submit};
};
