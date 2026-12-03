import {mkdir,readFile,writeFile,rename,stat} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import * as cheerio from 'cheerio';
import mammoth from 'mammoth';
import {validateUrl} from './library.mjs';

const VERSION=3,MAX_TOTAL=40*1024*1024;
const hash=value=>createHash('sha256').update(value).digest('hex');
const escape=value=>String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeImage=/^image\/(png|jpeg|gif|webp|avif)$/;
const safeFont=/^(font\/(woff2?|ttf|otf)|application\/(font-woff|vnd.ms-fontobject|x-font-ttf))$/;
const allowedTags=new Set('div span section article main header footer aside p h1 h2 h3 h4 h5 h6 strong em b i s u del ins small sub sup a ul ol li dl dt dd table caption thead tbody tfoot tr th td colgroup col pre code blockquote br hr figure figcaption img details summary font mark abbr time address center'.split(' '));
const dropTags='script,style,noscript,iframe,frame,frameset,object,embed,applet,meta,link,base,form,input,button,textarea,select,option,template,canvas,svg,math,video,audio,source,track';
const attributes=new Set('id class style title lang dir align width height colspan rowspan start type reversed color face size datetime scope leaf'.split(' '));
const dataImage=url=>/^data:image\/(png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(url)&&url.length<16*1024*1024;
export const pageCSP="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-popups allow-popups-to-escape-sandbox";

export async function fetchReaderAsset(value,{kind='image',limit=12*1024*1024}={}){
  let current=await validateUrl(value),response;const signal=AbortSignal.timeout(7000);
  for(let i=0;i<=4;i++){
    response=await fetch(current,{redirect:'manual',signal,headers:{'User-Agent':'Mozilla/5.0 Zhiyu/0.1','Accept':kind==='style'?'text/css,*/*;q=0.1':'image/avif,image/webp,image/*,*/*;q=0.1'}});
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get('location');await response.body?.cancel();if(!location||i===4)throw new Error('资源重定向无效。');current=await validateUrl(new URL(location,current).href);continue;
    }break;
  }
  if(!response.ok){await response.body?.cancel();throw new Error(`资源下载失败（HTTP ${response.status}）。`);}
  const mime=(response.headers.get('content-type')||'').split(';')[0].toLowerCase();
  if(!(kind==='style'?mime==='text/css':safeImage.test(mime)||safeFont.test(mime))){await response.body?.cancel();throw new Error('资源类型无法用于原文排版。');}
  if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw new Error('资源超过缓存上限。');}
  const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.byteLength;if(size>limit)throw new Error('资源超过缓存上限。');chunks.push(chunk);}return {buffer:Buffer.concat(chunks),mime};
}

const fallbackCSS=`
html,body{margin:0!important;min-width:0!important;background:#fff!important;color:#252525;font:16px/1.8 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;overflow-wrap:break-word}
.zhiyu-page{padding:22px 24px;max-width:820px;margin:0 auto;box-sizing:border-box}
.zhiyu-page #js_content{display:block!important;visibility:visible!important;opacity:1!important;padding:0!important;overflow:visible!important;min-height:0!important}
.zhiyu-page img{max-width:100%;height:auto}.zhiyu-page pre{max-width:100%;overflow:auto;box-sizing:border-box}.zhiyu-page table{border-collapse:collapse;max-width:100%}.zhiyu-page th,.zhiyu-page td{padding:8px;border:1px solid #ddd}.zhiyu-page a{color:#576b95}
.zhiyu-page .code-snippet__fix{position:relative;overflow:auto;border-radius:6px;background:#f6f8fa;margin:18px 0;padding:14px 16px}.zhiyu-page .code-snippet__js{font:12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre;word-break:normal}.zhiyu-page pre.code-snippet__js{padding:0;margin:0;overflow:visible}.zhiyu-page pre.code-snippet__js>code{display:block;min-height:1.7em}.zhiyu-page .code-snippet__comment{color:#8a9199}.zhiyu-page .code-snippet__keyword{color:#a626a4}.zhiyu-page .code-snippet__string{color:#50a14f}.zhiyu-page .code-snippet__number{color:#986801}
.zhiyu-page section.code-snippet__fix{display:flex;gap:14px}.zhiyu-page .code-snippet__line-index{list-style:none;flex:none;margin:0;padding:0 12px 0 0;border-right:1px solid #ddd;counter-reset:code-line;color:#9ba1aa;text-align:right;user-select:none}.zhiyu-page .code-snippet__line-index>li{height:1.7em;line-height:1.7em;margin:0;padding:0;counter-increment:code-line}.zhiyu-page .code-snippet__line-index>li::before{content:counter(code-line)}.zhiyu-page section.code-snippet__fix>pre{min-width:max-content;flex:1}
.zhiyu-asset-note{font-size:12px;padding:10px 12px;margin:0 0 18px;background:#fff8eb;color:#957848;border-radius:6px}.zhiyu-missing-image{display:block;font-size:12px;padding:14px;border:1px dashed #d5cbbc;color:#998874;text-align:center}.zhiyu-table-scroll{overflow:auto;max-width:100%}
`;

function webUrl(value,base){try{const url=new URL(value,base);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;return url.href;}catch{return null;}}
async function mapLimit(values,fn){const output=new Array(values.length);let next=0;await Promise.all(Array.from({length:Math.min(4,values.length)},async()=>{while(next<values.length){const i=next++;output[i]=await fn(values[i],i);}}));return output;}
async function rewriteCSS(css,base,asset){
  const source=String(css).replace(/@import\s+(?:url\([^)]*\)|["'][^"']*["'])[^;]*;?/gi,'');
  const matches=[...source.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)];const replacements=new Map();
  await mapLimit([...new Set(matches.map(m=>m[2]))],async value=>{
    if(dataImage(value)){replacements.set(value,`url("${value}")`);return;}
    const url=webUrl(value,base);const local=url?await asset(url,'image'):null;replacements.set(value,local?`url("${local}")`:'none');
  });
  return source.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi,(_,q,value)=>replacements.get(value)||'none').replace(/</g,'\\3c ');
}

export async function formatHTML(html,{title='',sourceUrl,asset=async()=>null,stylesheet=async()=>null}={}){
  const $=cheerio.load(html),wechat=$('#js_content').first();
  const root=wechat.length?wechat:$('article').first().length?$('article').first():$('main').first().length?$('main').first():$('body');
  let css=$('style').map((_,el)=>$(el).text()).get().join('\n');
  let sheets=$('link[rel=stylesheet]').map((_,el)=>webUrl($(el).attr('href'),sourceUrl)).get().filter(Boolean);
  if(wechat.length)sheets=sheets.filter(url=>/\/assets\/index[.\-]|\/style\/page\/appmsg|weui\.min\.css/.test(url));
  const content=cheerio.load(`<div class="zhiyu-page">${root.is('body')?root.html()||'':$.html(root)}</div>`,{},false);
  content(dropTags).remove();
  const elements=content('*').toArray();
  for(const el of elements){
    const node=content(el),tag=el.tagName?.toLowerCase();if(!allowedTags.has(tag)){node.replaceWith(node.contents());continue;}
    for(const name of Object.keys(el.attribs||{})){
      if(attributes.has(name)||name==='href'&&tag==='a'||['src','alt','data-src','data-original'].includes(name)&&tag==='img')continue;
      node.removeAttr(name);
    }
    if(tag==='a'){const value=node.attr('href')||'';if(value.startsWith('#'))node.attr('href',value);else{const url=webUrl(value,sourceUrl);if(url)node.attr('href',url).attr('target','_blank').attr('rel','noopener noreferrer');else node.removeAttr('href');}}
  }
  const images=content('img').toArray();let failed=0;
  await mapLimit(images,async(el,i)=>{
    const node=content(el),src=node.attr('data-src')||node.attr('data-original')||node.attr('src')||'';
    node.removeAttr('data-src').removeAttr('data-original');
    let local=dataImage(src)?src:null;const url=webUrl(src,sourceUrl);if(!local&&url&&i<80)local=await asset(url,'image');
    if(local)node.attr('src',local).attr('loading','lazy').attr('referrerpolicy','no-referrer');
    else {failed++;node.replaceWith(`<span class="zhiyu-missing-image">${escape(node.attr('alt')||'图片暂未缓存，可联网后重新加载排版')}</span>`);}
  });
  // CSS URLs on inline attributes must also use local cached assets.
  await mapLimit(content('[style]').toArray(),async el=>{const node=content(el);if(/url\s*\(/i.test(node.attr('style')||''))node.attr('style',await rewriteCSS(node.attr('style'),sourceUrl,asset));});
  // Cache article images first so unrelated stylesheet icons cannot consume their budget.
  const external=await mapLimit([...new Set(sheets)].slice(0,8),async url=>{const text=await stylesheet(url);return text?rewriteCSS(text,url,asset):'';});
  css=await rewriteCSS(css,sourceUrl,asset);
  content('table').each((_,el)=>content(el).wrap('<div class="zhiyu-table-scroll"></div>'));
  const note=failed?`<div class="zhiyu-asset-note">${failed} 张图片未能缓存。可联网后点击“重新加载排版”，或查看来源文章。</div>`:'';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>${external.join('\n')}\n${css}\n${fallbackCSS}</style></head><body>${note}${content.html()}</body></html>`;
}

export class FormattedReader {
  constructor(library,{download=fetchReaderAsset}={}){this.library=library;this.download=download;this.jobs=new Map();}
  dir(id){return path.join(this.library.folder(id),'reading');}
  async manifest(id){try{return JSON.parse(await readFile(path.join(this.dir(id),'manifest.json'),'utf8'));}catch{return {assets:{}};}}
  async page(id,{refresh=false}={}){
    if(this.jobs.has(id))return this.jobs.get(id);
    const job=this.prepare(id,refresh);this.jobs.set(id,job);try{return await job;}finally{this.jobs.delete(id);}
  }
  async prepare(id,refresh){
    const r=this.library.resource(id);if(!r.filename)throw new Error('资源尚未保存。');
    const file=this.library.resourceFile(r),info=await stat(file),fingerprint=`${r.filename}/${info.size}/${info.mtimeMs}`,dir=this.dir(id);
    let manifest=await this.manifest(id);if(!refresh&&manifest.version===VERSION&&manifest.fingerprint===fingerprint){try{return await readFile(path.join(dir,'page.html'),'utf8');}catch{}}
    await mkdir(path.join(dir,'assets'),{recursive:true});let total=0,count=0;const pending=new Map();
    const load=async(url,kind)=>{
      const key=hash(url);const existing=manifest.assets[key];if(existing){try{const bytes=await readFile(path.join(dir,'assets',key));return kind==='style'?bytes.toString('utf8'):`/api/resources/${id}/assets/${key}`;}catch{}}
      if(pending.has(key))return pending.get(key);
      const job=(async()=>{if(count++>=100||total>=MAX_TOTAL)return null;try{const result=await this.download(url,{kind,limit:Math.min(kind==='style'?2*1024*1024:12*1024*1024,MAX_TOTAL-total)});if(total+result.buffer.length>MAX_TOTAL)return null;total+=result.buffer.length;await writeFile(path.join(dir,'assets',key),result.buffer);manifest.assets[key]={mime:result.mime,size:result.buffer.length};return kind==='style'?result.buffer.toString('utf8'):`/api/resources/${id}/assets/${key}`;}catch{return null;}})();pending.set(key,job);return job;
    };
    let html,sourceUrl=r.finalUrl||r.sourceUrl;
    if(r.mime?.includes('html')||/\.html?$/i.test(r.filename))html=await readFile(file,'utf8');
    else if(/\.docx$/i.test(r.filename))html=(await mammoth.convertToHtml({path:file})).value;
    else throw new Error('此文件没有网页排版，可选择纯文本或原文件查看。');
    const page=await formatHTML(html,{title:r.title,sourceUrl,asset:load,stylesheet:url=>load(url,'style')});
    manifest={...manifest,version:VERSION,fingerprint};
    await writeFile(path.join(dir,'page.html.tmp'),page);await rename(path.join(dir,'page.html.tmp'),path.join(dir,'page.html'));
    await writeFile(path.join(dir,'manifest.json.tmp'),JSON.stringify(manifest));await rename(path.join(dir,'manifest.json.tmp'),path.join(dir,'manifest.json'));return page;
  }
  async asset(id,key){if(!/^[a-f0-9]{64}$/.test(key))throw new Error('无效的排版资源。');const manifest=await this.manifest(id),entry=manifest.assets[key];if(!entry||!safeImage.test(entry.mime)&&!safeFont.test(entry.mime))throw new Error('没有找到排版资源。');return {file:path.join(this.dir(id),'assets',key),mime:entry.mime};}
}
