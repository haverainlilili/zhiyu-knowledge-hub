import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
const serverBase=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const { Library, safeName, isPrivateAddress, validateUrl }=await import(new URL('library.mjs',serverBase));
const { extractHtml, extractFile }=await import(new URL('extract.mjs',serverBase));
const { startServer }=await import(new URL('index.mjs',serverBase));

const fixtureDomains=JSON.parse(await readFile(new URL('./fixtures/taxonomy.json',import.meta.url),'utf8'));
async function setup(t,{withStructure=true}={}){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};const library=await new Library(options).init();if(withStructure){library.catalog.domains=structuredClone(fixtureDomains);await library.persist();}return {dir,options,library};}

test('首次启动没有示例或预置结构，领域仅根据导入正文建立并在重启后保留',async t=>{
  const {library,options}=await setup(t,{withStructure:false});
  assert.deepEqual(library.state().resources,[]);assert.deepEqual(library.state().domains,[]);
  const r=await library.addFile({filename:'article.txt',buffer:Buffer.from('长期记忆保存跨任务的知识信息，检索过程会召回当前任务相关的资料。')});await library.jobs;
  assert.equal(r.status,'ready');assert.ok(r.summary.length>0);assert.equal(r.classifications.length,1);assert.equal(r.classificationReviewed,false);
  const next=await new Library(options).init();assert.equal(next.state().resources.length,1);assert.deepEqual(next.state().domains,library.catalog.domains);assert.equal(next.state().domains.length,1);
  const d=await next.addDomain({name:'自己的领域',topicName:'自己的主题'});assert.equal(d.topics.length,1);assert.equal(d.topics[0].nodes.length,1);
  const reopened=await new Library(options).init();assert.deepEqual(reopened.catalog.domains,next.catalog.domains);assert.equal(reopened.resource(r.id).summary,r.summary);
});

const wechatUrl='https://mp.weixin.qq.com/s/test-article';
const verificationHtml='<html><title>微信公众平台</title><body><p>当前环境异常，完成验证后即可继续访问。</p><button>去验证</button></body></html>';
const articleHtml='<html><title>微信公众平台</title><body><h1 id="activity-name">Agent 记忆的设计</h1><a id="js_name">测试公众号</a><div id="js_content"><p>长期记忆保存跨任务的知识，记忆检索会将相关内容召回当前上下文。</p><p>情景记忆记录经历，语义记忆存储稳定的事实与概念。</p></div><footer>点赞 在看 广告 评论</footer><script>alert(1)</script></body></html>';
test('公众号提取优先选择正文，验证页不会被视为正文',()=>{
  const article=extractHtml(articleHtml);assert.equal(article.title,'Agent 记忆的设计');assert.equal(article.author,'测试公众号');assert.match(article.text,/长期记忆/);assert.ok(!article.text.includes('点赞'));assert.equal(article.accessBlocked,false);
  const blocked=extractHtml(verificationHtml);assert.equal(blocked.accessBlocked,true);assert.equal(blocked.text,'');assert.match(blocked.accessMessage,/当前环境异常/);
});
test('验证页不调用 AI；浏览器正文可补充到原资源并保留原始快照',async t=>{
  const {library}=await setup(t);let aiCalls=0;library.settings.aiEnabled=true;library.aiSummary=async()=>{aiCalls++;return {summary:'长期记忆与检索的设计说明。',classifications:[]};};
  const r=await library.addFile({filename:'网页快照.html',mime:'text/html',buffer:Buffer.from(verificationHtml)});r.sourceUrl=wechatUrl;r.sourceType='link';await library.jobs;
  assert.equal(r.status,'blocked');assert.equal(r.summary,'');assert.equal(r.hasText,false);assert.equal(aiCalls,0);const snapshot=library.resourceFile(r);
  await assert.rejects(library.capturePage(r.id,{url:wechatUrl,html:verificationHtml}),/还没有看到文章正文/);
  await assert.rejects(library.capturePage(r.id,{url:'https://other.example/article',html:articleHtml}),/仅用于/);
  await library.updateResource(r.id,{read:true});await library.capturePage(r.id,{url:wechatUrl,html:articleHtml});await library.jobs;
  assert.equal(r.status,'ready');assert.equal(r.title,'Agent 记忆的设计');assert.equal(r.read,true);assert.equal(r.sourceUrl,wechatUrl);assert.equal(r.importMethod,'browser');assert.equal(aiCalls,1);assert.equal(await readFile(snapshot,'utf8'),verificationHtml);
});
test('粘贴正文沿用原资源 ID、来源和阅读状态，保存 Markdown 并归类',async t=>{
  const {library}=await setup(t);const r=await library.addFile({filename:'blocked.html',mime:'text/html',buffer:Buffer.from(verificationHtml)});r.sourceUrl=wechatUrl;await library.jobs;await library.updateResource(r.id,{read:true});const count=library.catalog.resources.length;
  await library.addText({resourceId:r.id,title:'Agent 的长期记忆',text:'长期记忆保存跨任务的知识信息，检索过程将相关的语义记忆放回工作记忆。',sourceUrl:wechatUrl});await library.jobs;
  assert.equal(library.catalog.resources.length,count);assert.equal(r.status,'ready');assert.equal(r.read,true);assert.equal(r.sourceUrl,wechatUrl);assert.equal(r.importMethod,'paste');assert.ok(r.classifications.some(c=>c.topicId==='memory'));assert.match(await readFile(library.resourceFile(r),'utf8'),/^# Agent 的长期记忆/);
});
test('升级时修正历史上误判为已成功的公众号验证页',async t=>{
  const {library,options}=await setup(t);const r=await library.addFile({filename:'old.html',mime:'text/html',buffer:Buffer.from(verificationHtml)});await library.jobs;r.status='ready';r.sourceUrl=wechatUrl;r.summary='当前环境异常，完成验证后即可继续访问。';r.hasText=true;delete r.articleChecked;await library.persist();
  const next=await new Library(options).init();assert.equal(next.resource(r.id).status,'blocked');assert.equal(next.resource(r.id).summary,'');assert.equal((await next.content(r.id)).text,'');
});

test('Word 文件提取正文并生成提要',async t=>{
  const {library}=await setup(t);const bytes=await readFile(new URL('./fixtures/memory.docx',import.meta.url));const r=await library.addFile({filename:'memory.docx',buffer:bytes});await library.jobs;assert.equal(r.status,'ready',r.error);assert.match(r.summary,/长期记忆/);assert.ok(r.classifications.some(c=>c.topicId==='memory'));
});

test('文件落盘、提要、知识归类与阅读状态在重启后保留',async t=>{
  const {options,library}=await setup(t);const text='# Agent 长期记忆\n\n长期记忆保存用户偏好与跨任务经历。语义记忆存储稳定知识，情景记忆记录任务轨迹。检索过程将相关的记忆放回工作记忆。';
  const r=await library.addFile({filename:'memory.md',mime:'text/markdown',buffer:Buffer.from(text)});await library.jobs;
  assert.equal(r.status,'ready');assert.ok(r.summary.length>20);assert.ok(r.classifications.some(c=>c.topicId==='memory'));assert.equal(await readFile(library.resourceFile(r),'utf8'),text);
  await library.updateResource(r.id,{read:true});const reopened=await new Library(options).init();assert.equal(reopened.resource(r.id).read,true);assert.equal((await reopened.content(r.id)).text,text);
});
test('不支持的文件也保存原始内容，并明确提要状态',async t=>{
  const {library}=await setup(t);const bytes=Buffer.from([1,2,3,4]);const r=await library.addFile({filename:'archive.bin',buffer:bytes});await library.jobs;
  assert.equal(r.status,'needs-content');assert.equal(r.summaryMethod,'metadata');assert.deepEqual(await readFile(library.resourceFile(r)),bytes);
});
test('名为 extracted.txt 的原文件不会被提取缓存覆盖',async t=>{
  const {library}=await setup(t);const bytes=Buffer.from('   Agent memory stores knowledge.\n\n');const r=await library.addFile({filename:'extracted.txt',mime:'text/plain',buffer:bytes});await library.jobs;assert.deepEqual(await readFile(library.resourceFile(r)),bytes);
});
test('归类不能引用不存在的领域，图谱不能保存无效关系',async t=>{
  const {library}=await setup(t);assert.throws(()=>library.validateClassifications([{domainId:'unknown',topicId:'unknown',nodeIds:[]}]),/不存在/);
  const topic=library.catalog.domains[0].topics[0];await assert.rejects(library.saveGraph({topicId:topic.id,nodes:topic.nodes,edges:[{from:'missing',to:topic.nodes[0].id,label:'关联'}]}),/有效节点/);
});
test('网页提取移除脚本和导航，文件名与内网链接检查有效',async()=>{
  const data=extractHtml('<html><title>网页标题</title><body><nav>导航</nav><article><h1>记忆检索</h1><p>足够长的文章正文。'.repeat(5)+'</p><script>alert(1)</script></article></body></html>');
  assert.ok(data.text.includes('记忆检索'));assert.ok(!data.text.includes('alert'));assert.ok(!data.text.includes('导航'));assert.equal(safeName('../../evil.html'),'evil.html');
  for(const addr of ['127.0.0.1','10.1.2.3','192.168.1.1','172.17.0.1','::1','fc00::1','::ffff:127.0.0.1'])assert.equal(isPrivateAddress(addr),true);
  assert.equal(isPrivateAddress('8.8.8.8'),false);await assert.rejects(validateUrl('http://127.0.0.1/data'),/内网/);await assert.rejects(validateUrl('http://198.18.1.1/data'),/内网/);await assert.rejects(validateUrl('file:///etc/passwd'),/仅支持/);
});
test('AI 接口成功生成摘要，接口失败时仍保留本地提要',async t=>{
  const {library}=await setup(t);let fail=false;
  const mock=http.createServer(async(req,res)=>{for await(const chunk of req){}res.writeHead(fail?500:200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({summary:'这是一段模型生成的记忆系统中文摘要。',classifications:[{domainId:'agent',topicId:'memory',nodeIds:['memory-2']}]})}}]}));});
  await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>mock.close(resolve)));
  await library.saveSettings({aiEnabled:true,endpoint:`http://127.0.0.1:${mock.address().port}/v1`,model:'test'});
  const first=await library.addFile({filename:'a.txt',buffer:Buffer.from('长期记忆保存跨任务的知识信息，检索会将相关知识放回当前上下文。')});await library.jobs;assert.equal(first.summaryMethod,'ai');assert.equal(first.classifications[0].nodeIds[0],'memory-2');
  fail=true;const second=await library.addFile({filename:'b.txt',buffer:Buffer.from('工作记忆用于当前任务上下文，长期记忆保存经验，记忆检索帮助召回知识。')});await library.jobs;assert.equal(second.status,'ready');assert.equal(second.summaryMethod,'extractive');assert.match(second.aiError,/HTTP 500/);
  assert.ok(!('apiKey' in library.state().settings));
});
function makePdf(){
  const stream='BT /F1 12 Tf 40 760 Td (Agent memory stores knowledge and retrieves context.) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let data='%PDF-1.4\n';const offsets=[0];objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(data));data+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const start=Buffer.byteLength(data);data+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;return Buffer.from(data);
}
test('PDF 文本可提取，原始文件通过 API 完整返回，跨来源写请求被拒绝',async t=>{
  const {options}=await setup(t);const app=await startServer(options);t.after(()=>app.close());
  const bytes=makePdf();const imported=await fetch(`${app.url}/api/import-file`,{method:'POST',headers:{'x-zhiyu-request':'1','x-file-name':'paper.pdf','x-file-type':'application/pdf'},body:bytes});assert.equal(imported.status,202);const r=await imported.json();await app.library.jobs;
  assert.equal(app.library.resource(r.id).status,'ready',app.library.resource(r.id).error);assert.match((await app.library.content(r.id)).text,/Agent memory/);
  const download=await fetch(`${app.url}/api/resources/${r.id}/download`);assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
  const denied=await fetch(`${app.url}/api/resources/${r.id}`,{method:'PATCH',headers:{'x-zhiyu-request':'1','Content-Type':'application/json',Origin:'https://unrelated.example'},body:JSON.stringify({read:true})});assert.equal(denied.status,400);assert.equal(app.library.resource(r.id).read,false);
  const html=await app.library.addFile({filename:'unsafe.html',mime:'text/html',buffer:Buffer.from('<script>alert(1)</script><p>原始网页正文</p>')});await app.library.jobs;const file=await fetch(`${app.url}/api/resources/${html.id}/file`);assert.match(file.headers.get('content-disposition'),/^attachment/);assert.equal(file.headers.get('content-type'),'application/octet-stream');
});
