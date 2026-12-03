import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
const base=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library,completionEndpoint}=await import(new URL('library.mjs',base));
const {summarize,isChineseSummary}=await import(new URL('extract.mjs',base));
const {twoSentenceSummary}=await import(new URL('daily-notes-sync.mjs',base));
const {startServer}=await import(new URL('index.mjs',base));
const english='Models produce structured decisions with calibrated probabilities. Parallel sampling generates all outputs in a single query. The new training method improves automation workflows.';
const chinese='文章介绍面向自动化的结构化决策模型。核心方法是并行采样与概率校准，使输出能够直接用于软件工作流。';
async function fixture(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-chinese-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};return {options,library:await new Library(options).init()};}
async function mockModel(t,answer){const calls=[];const server=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);calls.push({path:req.url,request:JSON.parse(Buffer.concat(chunks).toString())});res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(typeof answer==='function'?answer():answer)}}]}));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));return {url:`http://127.0.0.1:${server.address().port}`,calls};}

test('本地提要只选中文正文，不用英文原句或代码冒充摘要；同步保留中文两句话',()=>{
  assert.equal(summarize(english),'');assert.equal(summarize('short English title'),'');assert.equal(isChineseSummary(english),false);
  const mixed=`${english}\n${chinese}\n\`\`\`python\ndef retrieve(query): return 1\n\`\`\``;
  const summary=summarize(mixed);assert.ok(isChineseSummary(summary));assert.match(summary,/并行采样/);assert.ok(!summary.includes('Models produce'));assert.ok(!summary.includes('def retrieve'));
  assert.equal(isChineseSummary('Jev 采用并行采样，输出带有置信度的结构化决策。'),true);
  assert.equal(isChineseSummary(`${chinese} ${english}`),false);
  const resource={title:'Introducing System One Models & Jev',status:'ready',summary:english,summaryMethod:'extractive'};
  assert.deepEqual(twoSentenceSummary(resource,{text:english}),{summary:'',summaryStatus:'unavailable'});
  const translated=twoSentenceSummary({...resource,summary:chinese,summaryMethod:'ai'});
  assert.equal(translated.summaryStatus,'ready');assert.equal(translated.summary.match(/[。！？.!?]/g).length,2);assert.ok(isChineseSummary(translated.summary));assert.ok(!translated.summary.includes('Introducing'));
  assert.match(translated.summary,/^文章介绍面向自动化的结构化决策模型。/);assert.match(translated.summary,/并行采样与概率校准/);
});

test('服务地址、API 地址与完整接口地址正确调用；外文资料生成中文，模型返回英文时不保存英文摘要',async t=>{
  assert.equal(completionEndpoint('https://example.com'),'https://example.com/v1/chat/completions');
  assert.equal(completionEndpoint('https://example.com/v1/'),'https://example.com/v1/chat/completions');
  assert.equal(completionEndpoint('https://example.com/proxy/v1'),'https://example.com/proxy/v1/chat/completions');
  assert.equal(completionEndpoint('https://example.com/v1/chat/completions'),'https://example.com/v1/chat/completions');
  const {library}=await fixture(t);let answer={summary:chinese,classifications:[]};const model=await mockModel(t,()=>answer);
  await library.saveSettings({aiEnabled:true,endpoint:model.url,model:'fixture-model'});
  const r=await library.addFile({filename:'model.txt',buffer:Buffer.from(english)});await library.jobs;
  assert.equal(r.summary,chinese);assert.equal(r.summaryMethod,'ai');assert.equal(model.calls[0].path,'/v1/chat/completions');assert.match(model.calls[0].request.messages[0].content,/无论正文是什么语言/);
  answer={summary:english,classifications:[]};const failed=await library.addFile({filename:'english.txt',buffer:Buffer.from(english)});await library.jobs;
  assert.equal(failed.status,'ready');assert.equal(failed.hasText,true);assert.equal(failed.summary,'');assert.match(failed.summaryNotice,/暂无中文摘要/);assert.match(failed.aiError,/未返回中文/);
  assert.equal((await library.content(failed.id)).text,english);
});

test('已有外文摘录在升级时清除为中文提示，中文手动提要保留，启动与同步不额外调用模型',async t=>{
  const {library,options}=await fixture(t);const r=await library.addFile({filename:'article.txt',buffer:Buffer.from(english)});const manual=await library.addFile({filename:'manual.txt',buffer:Buffer.from(chinese)});await library.jobs;
  await library.updateResource(manual.id,{summary:'用户手动整理的中文摘要，重点说明并行采样和概率校准。'});
  await library.updateResource(r.id,{read:true});r.summary=english;r.summaryMethod='extractive';delete r.summaryVersion;await library.persist();
  const old={id:r.id,title:r.title,readAt:r.readAt,createdAt:r.createdAt,classifications:structuredClone(r.classifications),domains:structuredClone(library.catalog.domains),bytes:await readFile(library.resourceFile(r)),manual:manual.summary};
  const model=await mockModel(t,{summary:chinese,classifications:[]});await library.saveSettings({aiEnabled:true,endpoint:model.url,model:'fixture-model'});const settings=await readFile(library.settingsFile);
  const next=await new Library(options).init(),resource=next.resource(r.id);
  assert.equal(resource.summary,'');assert.match(resource.summaryNotice,/暂无中文摘要/);assert.equal(resource.read,true);assert.equal(resource.readAt,old.readAt);assert.equal(resource.createdAt,old.createdAt);assert.equal(resource.title,old.title);assert.deepEqual(resource.classifications,old.classifications);assert.deepEqual(next.catalog.domains,old.domains);assert.deepEqual(await readFile(next.resourceFile(resource)),old.bytes);assert.equal(next.resource(manual.id).summary,old.manual);assert.deepEqual(await readFile(next.settingsFile),settings);
  await next.persist();const stable=await readFile(next.file);await new Library(options).init();assert.deepEqual(await readFile(next.file),stable);assert.equal(model.calls.length,0);
});

test('重新生成只更新摘要，保留原文、已读与人工分类，拒绝重复与跨来源调用，失败保留已有中文',async t=>{
  const {options}=await fixture(t);const app=await startServer(options);t.after(()=>app.close());const library=app.library;
  const r=await library.addFile({filename:'original.txt',buffer:Buffer.from(english)});await library.jobs;await library.updateResource(r.id,{read:true});const original=await readFile(library.resourceFile(r)),before=structuredClone(r),domains=structuredClone(library.catalog.domains);
  library.settings.aiEnabled=true;let notify;const started=new Promise(resolve=>notify=resolve);let release;const gate=new Promise(resolve=>release=resolve);let calls=0;
  library.aiSummary=async()=>{calls++;notify();await gate;return {summary:chinese,classifications:[],suggestion:null};};
  const operation=library.regenerateSummary(r.id);await started;await assert.rejects(library.regenerateSummary(r.id),/正在处理/);release();await operation;
  assert.equal(calls,1);assert.equal(r.summary,chinese);assert.equal(r.summaryMethod,'ai');assert.equal(r.read,before.read);assert.equal(r.readAt,before.readAt);assert.equal(r.createdAt,before.createdAt);assert.deepEqual(r.classifications,before.classifications);assert.deepEqual(library.catalog.domains,domains);assert.deepEqual(await readFile(library.resourceFile(r)),original);
  library.aiSummary=async()=>{throw new Error('接口不可用');};await library.regenerateSummary(r.id);assert.equal(r.summary,chinese);assert.match(r.aiError,/不可用/);
  const denied=await fetch(`${app.url}/api/resources/${r.id}/summary`,{method:'POST',headers:{'x-zhiyu-request':'1',Origin:'https://unrelated.example'}});assert.equal(denied.status,400);
  library.aiSummary=async()=>({summary:chinese,classifications:[]});const success=await fetch(`${app.url}/api/resources/${r.id}/summary`,{method:'POST',headers:{'x-zhiyu-request':'1'}});assert.equal(success.status,200);assert.equal((await success.json()).summary,chinese);
});
