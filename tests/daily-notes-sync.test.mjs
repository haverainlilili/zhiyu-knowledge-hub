import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,readdir,stat,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
const serverBase=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',serverBase));
const {DailyNotesSync,addedDay,twoSentenceSummary}=await import(new URL('daily-notes-sync.mjs',serverBase));
async function setup(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-daily-sync-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};return {options,library:await new Library(options).init()};}
const data=()=>({id:'resource-1',title:'Agent 记忆',createdAt:'2026-10-08T16:10:00.000Z',status:'ready',sourceType:'link',sourceUrl:'https://example.com/article',summary:'文章介绍长期记忆的组织问题。核心方法是结合摘要压缩和按需检索，减少上下文占用。',summaryMethod:'ai',hasText:true,read:false,classifications:[],classificationVersion:1});
const snapshot=async(library,day='2026-10-09')=>JSON.parse(await readFile(path.join(library.dailyNotesSync.directory,`${day}.json`),'utf8'));

test('按上海首次添加日期补导历史资源，摘要严格两句且不调用模型',async t=>{
  assert.equal(addedDay('2026-10-08T15:59:59.000Z'),'2026-10-08');assert.equal(addedDay('2026-10-08T16:00:00.000Z'),'2026-10-09');
  const {options,library}=await setup(t);const r=data();r.createdAt='2025-12-31T17:10:00.000Z';library.catalog.resources=[r];await writeFile(library.file,JSON.stringify(library.catalog));
  const next=new Library(options);let aiCalls=0;next.aiSummary=async()=>{aiCalls++;throw new Error('不能调用模型');};await next.init();
  const day=await snapshot(next,'2026-01-01');assert.equal(day.date,'2026-01-01');assert.equal(day.timeZone,'Asia/Shanghai');assert.equal(day.schemaVersion,1);assert.equal(day.source,'zhiyu');
  assert.equal(day.resources[0].addedAt,r.createdAt);assert.equal(day.resources[0].read,false);assert.equal(day.resources[0].summaryStatus,'ready');assert.equal(day.resources[0].summary.match(/[。！？.!?]/g).length,2);assert.match(day.resources[0].summary,/资料讨论Agent 记忆。核心内容是.*结合摘要压缩和按需检索/);assert.equal(aiCalls,0);
  assert.equal(next.resource(r.id).summary,r.summary);assert.equal(next.state().dailyNotesSync.status,'ready');
});
test('处理状态、已读、摘要及分类改名更新原添加日，未变化时不重写或重置时间',async t=>{
  const {library}=await setup(t);const r=data();r.createdAt='2026-09-01T02:10:00.000Z';library.catalog.resources=[r];library.catalog.domains=[{id:'agent',name:'Agent',topics:[{id:'memory',name:'记忆',nodes:[],edges:[]}]}];r.classifications=[{domainId:'agent',topicId:'memory',nodeIds:[]}];
  let clock='2026-10-09T01:00:00.000Z';library.dailyNotesSync.now=()=>clock;await library.persist();const first=await snapshot(library,'2026-09-01'),file=path.join(library.dailyNotesSync.directory,'2026-09-01.json'),mtime=(await stat(file)).mtimeMs;
  clock='2026-10-09T02:00:00.000Z';await library.persist();assert.deepEqual(await snapshot(library,'2026-09-01'),first);assert.equal((await stat(file)).mtimeMs,mtime);
  await library.updateResource(r.id,{read:true});let current=await snapshot(library,'2026-09-01');assert.equal(current.resources[0].read,true);assert.equal(current.resources[0].updatedAt,clock);assert.equal(current.resources[0].addedAt,r.createdAt);
  clock='2026-10-09T03:00:00.000Z';await library.renameCategory({kind:'domain',id:'agent',name:'智能体'});current=await snapshot(library,'2026-09-01');assert.deepEqual(current.resources[0].categories,['智能体 / 记忆']);assert.equal(current.resources[0].updatedAt,clock);
  await library.updateResource(r.id,{summary:'资料讨论记忆系统设计。核心方法是按需检索长期记忆，降低上下文占用。'});assert.match((await snapshot(library,'2026-09-01')).resources[0].summary,/按需检索长期记忆/);
  r.status='processing';await library.persist();current=await snapshot(library,'2026-09-01');assert.equal(current.resources[0].status,'processing');assert.equal(current.resources[0].summaryStatus,'pending');assert.equal(current.resources[0].summary,'');
  r.status='ready';await library.persist();assert.equal((await snapshot(library,'2026-09-01')).resources[0].summaryStatus,'ready');assert.deepEqual(await readdir(library.dailyNotesSync.directory),['2026-09-01.json']);
});
test('删除资源写空快照，重启后仍保留；有效快照恢复后不重复导出',async t=>{
  const {options,library}=await setup(t);library.catalog.resources=[data()];await library.persist();const first=await snapshot(library);
  const reopened=await new Library(options).init();assert.deepEqual(await snapshot(reopened),first);
  reopened.catalog.resources=[];await reopened.persist();assert.deepEqual((await snapshot(reopened)).resources,[]);
  const next=await new Library(options).init();assert.deepEqual((await snapshot(next)).resources,[]);assert.equal(next.dailyNotesSync.status.dateCount,1);assert.equal(next.dailyNotesSync.status.resourceCount,0);
});
test('导出不包含原文、原文件路径或密钥，缺正文不编造摘要',async t=>{
  const {library}=await setup(t);const secret='unit-test-key-private-abcdef';library.settings.apiKey=secret;
  const r=data();r.title=`记忆设计\0 ${secret}`;r.summary=`API_KEY=${secret}。采用按需检索与摘要压缩，目录在 /Users/test/知屿资源库/private/original.txt。`;r.sourceType='long-kind-'.repeat(8);r.status='long-status-'.repeat(8);r.sourceUrl=`https://example.com/article?api_key=${secret}&token=private-token&view=public`;r.localPath='/Users/test/private/original.txt';r.text='不能复制的完整原文内容';r.apiKey=secret;library.catalog.resources=[r];await library.persist();
  const day=await snapshot(library),serialized=JSON.stringify(day);assert.ok(!serialized.includes(secret));assert.ok(!serialized.includes('private-token'));assert.ok(!serialized.includes('/Users/'));assert.ok(!serialized.includes('不能复制的完整原文'));assert.ok(!('localPath' in day.resources[0]));assert.ok(!('text' in day.resources[0]));assert.ok(!('apiKey' in day.resources[0]));assert.equal(day.resources[0].sourceUrl,'https://example.com/article?view=public');
  assert.ok(!day.resources[0].title.includes('\0'));assert.equal(day.resources[0].sourceType.length,32);assert.equal(day.resources[0].status.length,64);
  for(const status of ['queued','downloading','processing'])assert.deepEqual(twoSentenceSummary({...r,status}),{summary:'',summaryStatus:'pending'});
  assert.deepEqual(twoSentenceSummary({...r,status:'blocked',summary:''}),{summary:'',summaryStatus:'unavailable'});
  assert.deepEqual(twoSentenceSummary({...r,status:'needs-content',summaryMethod:'metadata'}),{summary:'',summaryStatus:'unavailable'});
  const version=twoSentenceSummary({...data(),title:'Agent v1.0 如何设计？',summary:'使用两层记忆结构！检索降低上下文负担。'});assert.equal(version.summary.match(/[。！？.!?]/g).length,2);
});
test('新增处理只沿用既有 AI 调用，重复同步与重启不再调用 AI',async t=>{
  const {options,library}=await setup(t);let aiCalls=0;library.settings.aiEnabled=true;library.aiSummary=async()=>{aiCalls++;return {summary:'文章介绍长期记忆的组织问题。核心方法是结合摘要压缩和按需检索，减少上下文占用。',classifications:[]};};
  const r=await library.addFile({filename:'memory.txt',buffer:Buffer.from('长期记忆保存跨任务的信息，按需检索会降低上下文占用。')});await library.jobs;const day=addedDay(r.createdAt),record=(await snapshot(library,day)).resources[0];
  assert.equal(record.summaryStatus,'ready');assert.equal(record.read,false);assert.equal(aiCalls,1);await library.persist();await library.persist();assert.equal(aiCalls,1);
  const next=new Library(options);next.aiSummary=library.aiSummary;await next.init();assert.equal(aiCalls,1);assert.equal((await snapshot(next,day)).resources[0].id,r.id);assert.deepEqual((await snapshot(next,day)).resources[0],record);
});
test('原子发布并串行更新，写端失败不阻断资源保存且后续可恢复',async t=>{
  const {library}=await setup(t);const blockingFile=path.join(library.dataDir,'sync');await rm(blockingFile,{recursive:true,force:true});await writeFile(blockingFile,'blocked');library.dailyNotesSync.initialized=false;
  library.catalog.resources=[data()];await library.persist();assert.equal(JSON.parse(await readFile(library.file,'utf8')).resources.length,1);assert.equal(library.state().dailyNotesSync.status,'error');
  await rm(blockingFile);await library.persist();assert.equal(library.dailyNotesSync.status.status,'ready');
  const writes=[];for(let i=0;i<8;i++){library.catalog.resources[0].title=`记忆设计 ${i}`;writes.push(library.persist());}await Promise.all(writes);assert.equal((await snapshot(library)).resources[0].title,'记忆设计 7');assert.deepEqual(await readdir(library.dailyNotesSync.directory),['2026-10-09.json']);assert.equal((await stat(path.join(library.dailyNotesSync.directory,'2026-10-09.json'))).mode&0o777,0o600);
});
test('重复 ID、错误添加时间及超限快照拒绝覆盖最后有效文件',async t=>{
  const {library}=await setup(t);library.catalog.resources=[data()];await library.persist();const good=await snapshot(library);
  const bad=[data(),{...data()}];await assert.rejects(library.dailyNotesSync.publish({resources:bad,domains:[]}),/ID/);assert.deepEqual(await snapshot(library),good);
  await assert.rejects(library.dailyNotesSync.publish({resources:[{...data(),createdAt:'bad-date'}],domains:[]}),/首次添加时间/);
  const many=Array.from({length:10001},(_,i)=>({...data(),id:`many-${i}`,status:'queued'}));await assert.rejects(library.dailyNotesSync.publish({resources:many,domains:[]}),/10000/);assert.deepEqual(await snapshot(library),good);
  const large=Array.from({length:5000},(_,i)=>({...data(),id:`large-${i}`,status:'queued',title:'长'.repeat(500),sourceUrl:`https://example.com/${'x'.repeat(2000)}`}));await assert.rejects(library.dailyNotesSync.publish({resources:large,domains:[]}),/10 MiB/);assert.deepEqual(await snapshot(library),good);
});
test('本地提要选择正文中的主要方法，保留摘要为两句而不复制代码块',()=>{
  const r={...data(),title:'混合检索：BM25 + RRF',summaryMethod:'extractive',summary:'【摘要】 混合检索、BM25、RRF，通过计算向量相似度来检索语义相近的文本。向量检索不足，无法匹配订单号等精确字符。\n```python\ndef hybrid_search(): return 1\n```'};
  const result=twoSentenceSummary(r,{text:'一、向量检索\n向量能够匹配语义相近的文本。\n采用向量检索与 BM25 双路召回，通过 RRF 融合结果，提高混合检索的召回率。'});assert.equal(result.summary.match(/[。！？.!?]/g).length,2);assert.match(result.summary,/采用向量检索与 BM25 双路召回/);assert.ok(!result.summary.includes('hybrid_search'));
});
