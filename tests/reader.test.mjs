import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import * as cheerio from 'cheerio';
const serverBase=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',serverBase));
const {FormattedReader,formatHTML,fetchReaderAsset,pageCSP}=await import(new URL('reader.mjs',serverBase));
const {startServer}=await import(new URL('index.mjs',serverBase));
const source='https://articles.example/posts/one';
const html='<html><head><style>.article h3 {color:blue}</style><link rel="stylesheet" href="/main.css"></head><body><nav>网站导航</nav><article class="article"><h3 style="color:rgb(43,119,191)">原格式标题</h3><p>长期记忆与检索的原文段落，含有<strong>加粗</strong>和<a href="../more">原链接</a>。</p><table><tr><th>指标</th><th>结果</th></tr><tr><td>召回</td><td>80%</td></tr></table><pre><code>def search():\n    return 1</code></pre><img data-src="/photo.png" alt="原文图片"><script>fetch("/api/state")</script><p onclick="alert(1)">正文</p><a href="javascript:alert(1)">非法链接</a><iframe src="https://evil.example"></iframe><form><button>发送</button></form></article></body></html>';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmL8AAAAASUVORK5CYII=','base64');
async function setup(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-reader-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};const library=await new Library(options).init();const r=await library.addFile({filename:'article.html',mime:'text/html',buffer:Buffer.from(html)});r.sourceUrl=source;await library.jobs;return {options,library,r};}

test('原文 HTML 保留容器样式、加粗、表格、代码和图片，移除活动内容',async()=>{
  const requested=[];const out=await formatHTML(html,{title:'原文标题',sourceUrl:source,asset:async url=>{requested.push(url);return '/local/image';},stylesheet:async()=>'.article{font-size:17px} @import "https://evil.example/style.css";'});const $=cheerio.load(out);
  assert.ok($('article.article').length);assert.match($('h3').attr('style'),/43,119,191/);assert.equal($('strong').text(),'加粗');assert.equal($('table td').first().text(),'召回');assert.equal($('pre code').text(),'def search():\n    return 1');assert.equal($('img').attr('src'),'/local/image');assert.equal($('img').attr('data-src'),undefined);assert.deepEqual(requested,['https://articles.example/photo.png']);
  assert.equal($('script,iframe,form,button,svg,math').length,0);assert.equal($('[onclick]').length,0);assert.equal($('a').last().attr('href'),undefined);assert.equal($('a').first().attr('href'),'https://articles.example/more');assert.equal($('a').first().attr('rel'),'noopener noreferrer');assert.ok(!$('style').text().includes('@import'));
  assert.match(pageCSP,/script-src 'none'/);assert.match(pageCSP,/sandbox/);assert.ok(!pageCSP.includes('allow-scripts'));
});
test('公众号懒加载图片和多行代码保留，CSS 图片改成本地资源，失败图片有明确提示',async()=>{
  const out=await formatHTML('<style>.photo{background:url("/background.png")}</style><div id="js_content" class="rich_media_content"><pre class="code-snippet__js"><code>line 1</code><code>    line 2</code></pre><img data-src="/missing.png"></div>',{sourceUrl:source,asset:async url=>url.endsWith('background.png')?'/cached/background':null});const $=cheerio.load(out);
  assert.equal($('#js_content').attr('class'),'rich_media_content');assert.equal($('pre code').length,2);assert.equal($('pre code').last().text(),'    line 2');assert.match($('style').text(),/\/cached\/background/);assert.equal($('img').length,0);assert.match($('.zhiyu-asset-note').text(),/1 张图片/);
});
test('缓存后的原文离线可读，原文件、提要和分类不变，图片资源可单独读取',async t=>{
  const {library,r}=await setup(t);let requests=0;const snapshot=JSON.stringify(r),original=await readFile(library.resourceFile(r));
  const reader=new FormattedReader(library,{download:async(url,{kind})=>{requests++;return {buffer:kind==='style'?Buffer.from('.article {font-size:17px}'):png,mime:kind==='style'?'text/css':'image/png'};}});
  const first=await reader.page(r.id);assert.equal(requests,2);assert.equal(JSON.stringify(r),snapshot);assert.deepEqual(await readFile(library.resourceFile(r)),original);
  const offline=new FormattedReader(library,{download:async()=>{throw new Error('离线');}});assert.equal(await offline.page(r.id),first);
  const $=cheerio.load(first),key=$('img').attr('src').split('/').at(-1),asset=await offline.asset(r.id,key);assert.equal(asset.mime,'image/png');assert.deepEqual(await readFile(asset.file),png);await assert.rejects(offline.asset(r.id,'../../catalog.json'),/无效/);
});
test('大型网站样式中的图标不会挤占正文图片的缓存额度',async t=>{
  const {library,r}=await setup(t);let requests=0;
  const icons=Array.from({length:105},(_,i)=>`.icon${i}{background:url(/icon${i}.png)}`).join('');
  const reader=new FormattedReader(library,{download:async(url,{kind})=>{requests++;return {buffer:kind==='style'?Buffer.from(icons):png,mime:kind==='style'?'text/css':'image/png'};}});
  const $=cheerio.load(await reader.page(r.id));assert.equal($('img[alt="原文图片"]').length,1);assert.equal($('.zhiyu-asset-note').length,0);assert.equal(requests,100);
  const asset=await reader.asset(r.id,$('img').attr('src').split('/').at(-1));assert.deepEqual(await readFile(asset.file),png);
});
test('重新加载可补齐失败的图片，下载拒绝内网与非网页协议',async t=>{
  const {library,r}=await setup(t);let fail=true;const reader=new FormattedReader(library,{download:async(url,{kind})=>{if(kind==='style')return {buffer:Buffer.from('p{line-height:2}'),mime:'text/css'};if(fail)throw new Error('离线');return {buffer:png,mime:'image/png'};}});
  assert.match(await reader.page(r.id),/1 张图片/);fail=false;const next=cheerio.load(await reader.page(r.id,{refresh:true}));assert.equal(next('img').length,1);assert.equal(next('.zhiyu-asset-note').length,0);
  await assert.rejects(fetchReaderAsset('http://127.0.0.1/private'),/内网/);await assert.rejects(fetchReaderAsset('file:///etc/passwd'),/仅支持/);
});
test('Word 可转换为排版阅读，网页排版 API 隔离脚本且原 HTML 仍以附件下载',async t=>{
  const {options,library}=await setup(t);const bytes=await readFile(new URL('./fixtures/memory.docx',import.meta.url));const doc=await library.addFile({filename:'note.docx',buffer:bytes});await library.jobs;const reader=new FormattedReader(library);const word=cheerio.load(await reader.page(doc.id));assert.ok(word('p').length);assert.match(word('body').text(),/长期记忆/);
  const app=await startServer(options);t.after(()=>app.close());const r=await app.library.addFile({filename:'safe.html',mime:'text/html',buffer:Buffer.from('<article><h2>原文标题</h2><p style="font-weight:bold">原文正文</p><script>alert(1)</script></article>')});await app.library.jobs;
  const response=await fetch(`${app.url}/api/resources/${r.id}/page`);assert.equal(response.status,200);assert.match(response.headers.get('content-security-policy'),/script-src 'none'/);const page=cheerio.load(await response.text());assert.equal(page('h2').text(),'原文标题');assert.equal(page('script').length,0);assert.equal(page('p').attr('style'),'font-weight:bold');
  const raw=await fetch(`${app.url}/api/resources/${r.id}/file`);assert.match(raw.headers.get('content-disposition'),/^attachment/);assert.match(await raw.text(),/<script>alert/);
});
