const escapeHtml=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function renderSummarySource(resource){
  if(resource.summaryMethod!=='ai'||!resource.summary?.trim())return '';
  const source=typeof resource.sourceUrl==='string'?resource.sourceUrl.trim():'';
  let valid=false;
  try{
    const url=new URL(source);
    valid=['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!/[\u0000-\u0020\u007f]/.test(source);
  }catch{}
  if(valid){
    const escaped=escapeHtml(source);
    return `<p class="summary-source">来源网址：<a href="${escaped}" target="_blank" rel="noopener noreferrer">${escaped}</a></p>`;
  }
  return `<p class="summary-source">来源：${resource.sourceType==='file'?'本地文件（未提供来源网址）':'未提供有效的来源网址'}</p>`;
}
