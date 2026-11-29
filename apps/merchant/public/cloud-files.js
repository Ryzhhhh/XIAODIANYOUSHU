window.createCloudFiles=function(ctx){
  let urls={avatar:'',logo:'',document:''};
  const api=()=>ctx.service();
  function reset(){urls={avatar:'',logo:'',document:''};}
  async function hydrate(w=ctx.workspace()){
    if(!w?.shop)return;const ticket=ctx.epoch(),links=await api().fileLinks(w);
    if(ticket===ctx.epoch())urls=links;
  }
  function panel(kind,row){
    const title={avatar:'个人头像',logo:'店铺标志',document:'店铺资料 PDF',product:'商品图片'}[kind];
    const url=kind==='product'?row.photo_url:urls[kind],document=kind==='document',exists=Boolean(row[{avatar:'avatar_path',logo:'logo_path',document:'attachment_path',product:'photo_path'}[kind]]);
    return `<div class="cloud-file-panel"><h3>${title}</h3>${url?(document?`<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">查看店铺资料 PDF</a>`:`<img class="cloud-file-preview" src="${esc(url)}" alt="${title}" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><small hidden>图片链接暂不可用，请重新读取。</small>`):exists?'<p class="crumb">文件已保存，预览暂不可用，请重新读取。</p>':'<p class="crumb">尚未上传</p>'}<label class="btn cloud-upload-label">${exists?'更换文件':'选择文件'}<input type="file" aria-label="上传${title}" accept="${document?'application/pdf':'image/jpeg,image/png,image/webp'}" data-file-kind="${kind}" data-id="${esc(row.id)}"></label><small>${document?'PDF':'JPG / PNG / WebP'}，最大 1MB。请先保存文字修改，再上传文件。</small></div>`;
  }
  async function change(input){
    const file=input.files?.[0];if(!file)return;
    const kind=input.dataset.fileKind,w=ctx.workspace();
    if(document.querySelector('[data-commerce-form="product"][data-dirty="true"]')){
      ctx.error('请先保存商品资料的修改，再上传图片。');input.value='';return;
    }
    const form=document.querySelector('[data-cloud-form="shop"],[data-cloud-form="profile"]');
    if(form){
      const base=form.dataset.cloudForm==='shop'?w.shop:w.profile;
      if([...new FormData(form)].some(([k,v])=>String(v)!==String(base[k]??''))){
        ctx.error('请先保存文字资料的修改，再上传文件。');input.value='';return;
      }
    }
    const row=kind==='avatar'?w.profile:kind==='product'?ctx.product(input.dataset.id):w.shop;
    await ctx.run(async()=>{
      const ticket=ctx.epoch();
      try{
        const saved=await api().uploadFile(kind,row,file,w.shop.id);if(ticket!==ctx.epoch())return;
        if(kind==='avatar')w.profile=saved;else if(kind!=='product')w.shop=saved;
        ctx.message('文件已保存到云端。');
        try{await hydrate(w);if(kind==='product')await ctx.reloadProducts();}
        catch(e){ctx.message('文件已保存，预览链接暂未刷新，请重新读取。');}
      }catch(e){
        if(e.uploadedPath)ctx.error('文件已上传，但资料引用尚未确认保存。请重新读取；如有待确认提交，先确认结果。');
        else throw e;
      }
    });
  }
  const avatar=()=>urls.avatar?`<img class="cloud-header-avatar" src="${esc(urls.avatar)}" alt="个人头像">`:'';
  const logo=()=>urls.logo?'<img src="'+esc(urls.logo)+'" alt="店铺标志">':'';
  return {reset,hydrate,panel,change,avatar,logo};
};
