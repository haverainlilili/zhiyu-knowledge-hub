import * as cheerio from 'cheerio';
import mammoth from 'mammoth';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function extractHtml(html) {
  const $=cheerio.load(html);
  const title=$('#activity-name').text() || $('meta[property="og:title"]').attr('content') || $('title').text() || $('h1').first().text();
  $('script,style,noscript,nav,footer,header,aside,form,iframe,svg').remove();
  $('br').replaceWith('\n'); $('p,h1,h2,h3,h4,li,pre,blockquote,section').each((_,el)=>$(el).append('\n\n'));
  const wechat=$('#js_content, .rich_media_content').first();
  const article=$('article').first(); const main=$('main').first();
  const root=wechat.text().trim()?wechat:article.text().trim().length>100?article:main.text().trim().length>100?main:$('body');
  const text=root.text().replace(/[ \t]+/g,' ').replace(/\n\s*\n\s*\n/g,'\n\n').trim();
  const blocked=!wechat.text().trim()&&text.length<1500&&/当前环境异常|完成验证后即可继续访问|访问过于频繁|请在微信客户端打开链接|该内容已被发布者删除|内容因违规无法查看|该内容暂时无法查看|链接已过期/.test(text);
  return {title:title.trim().replace(/\s+/g,' ').slice(0,200),text:blocked?'':text,accessBlocked:blocked,accessMessage:blocked?text.slice(0,180):null,author:wechat.length?$('#js_name').text().trim():null};
}

export async function extractFile(filePath,mime='') {
  const ext=path.extname(filePath).toLowerCase();
  if(ext==='.pdf' || mime.includes('pdf')) {
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data=new Uint8Array(await readFile(filePath));
    const task=getDocument({data,useSystemFonts:true,isEvalSupported:false,disableFontFace:true});
    const doc=await task.promise;
    try {
      const pages=[];
      for(let i=1;i<=Math.min(doc.numPages,300);i++) {
        const page=await doc.getPage(i); const content=await page.getTextContent();
        pages.push(content.items.map(item=>`${item.str}${item.hasEOL?'\n':' '}`).join(''));
        page.cleanup();
      }
      const metadata=await doc.getMetadata().catch(()=>null);
      return {text:pages.join('\n\n').trim(),title:metadata?.info?.Title || '',pages:doc.numPages,limited:doc.numPages>300};
    } finally {await task.destroy();}
  }
  if(ext==='.docx')return {text:(await mammoth.extractRawText({path:filePath})).value,title:''};
  if(['.html','.htm'].includes(ext)||mime.includes('html'))return extractHtml(await readFile(filePath,'utf8'));
  if(['.txt','.md','.markdown','.csv','.json','.yaml','.yml','.xml','.log','.js','.ts','.py','.mjs','.css','.tex','.rst'].includes(ext)||mime.startsWith('text/')) {
    const bytes=await readFile(filePath); const text=new TextDecoder('utf-8').decode(bytes);
    const first=text.match(/^#\s+(.+)$/m)?.[1]; return {text,title:first || ''};
  }
  return {text:'',title:'',unsupported:true};
}

export function isChineseSummary(value) {
  if(typeof value!=='string')return false;
  const text=value.trim(),han=(text.match(/\p{Script=Han}/gu)||[]).length,latin=(text.match(/[a-z]/gi)||[]).length;
  if(han<4||han/(han+latin)<.35||/```/.test(text))return false;
  return !text.split(/(?<=[。！？.!?])\s*|\n+/).some(s=>(s.match(/[a-z]+/gi)||[]).length>8&&(s.match(/\p{Script=Han}/gu)||[]).length<4);
}

export function summarize(text) {
  const cleaned=text.replace(/```[\s\S]*?```/g,' ').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/^#{1,6}\s*/gm,'').trim();
  if(!cleaned)return '';
  const sentences=cleaned.split(/(?<=[。！？.!?])\s*|\n+/).map(s=>s.trim()).filter(s=>s.length>=6&&s.length<700&&isChineseSummary(s)&&!/[{}]|\b(?:def|return|import|const|function)\b/.test(s));
  if(!sentences.length)return '';
  const terms=cleaned.toLowerCase().match(/[a-z][a-z-]{3,}|[\p{Script=Han}]{2,8}/gu)||[];
  const counts=new Map(); for(const word of terms)counts.set(word,(counts.get(word)||0)+1);
  const scored=sentences.slice(0,300).map((s,i)=>({s,i,score:(s.toLowerCase().match(/[a-z][a-z-]{3,}|[\p{Script=Han}]{2,8}/gu)||[]).reduce((a,w)=>a+Math.min(counts.get(w)||0,6),0)/Math.sqrt(s.length)+(i<5?3:0)}));
  const selected=scored.sort((a,b)=>b.score-a.score).slice(0,3).sort((a,b)=>a.i-b.i);
  let result=''; for(const {s} of selected){if(result.length+s.length>350&&result)continue;result+=`${result?' ':''}${s}`;}
  return result.length>350?`${result.slice(0,349)}…`:result;
}
