import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
const serverBase=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',serverBase));
const {validateAISuggestion,suggestLocal}=await import(new URL('organize.mjs',serverBase));
const {startServer}=await import(new URL('index.mjs',serverBase));
const hybrid='混合检索把向量检索和 BM25 关键词检索结合，使用 RRF 融合候选，再使用 Rerank 重排序，最后将结果拼上下文。';
const memory='工作记忆保存当前上下文，长期记忆保存跨任务信息，情景记忆记录经历，语义记忆存储事实，记忆检索将信息召回。';
async function setup(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-organize-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};return {options,library:await new Library(options).init()};}
async function add(library,title,text){const r=await library.addText({title,text});await library.jobs;assert.equal(r.status,'ready',r.error);return r;}
function graphValid(library){for(const r of library.catalog.resources)for(const c of r.classifications){const d=library.catalog.domains.find(d=>d.id===c.domainId);assert.ok(d);const topic=d.topics.find(t=>t.id===c.topicId);assert.ok(topic);assert.ok(c.nodeIds.every(id=>topic.nodes.some(n=>n.id===id)));}for(const d of library.catalog.domains)for(const topic of d.topics){assert.equal(new Set(topic.nodes.map(n=>n.id)).size,topic.nodes.length);assert.ok(topic.edges.every(e=>topic.nodes.some(n=>n.id===e.from)&&topic.nodes.some(n=>n.id===e.to)));}}

test('空分类库按文章主题生成分类、节点和依据，相近资源复用同一分类',async t=>{
  const {library}=await setup(t);assert.equal(library.catalog.domains.length,0);
  const r=await add(library,'混合检索：向量 + BM25 + RRF + Rerank',hybrid+'\n附录的示例提及 Python 和智能体的记忆系统。');
  const d=library.catalog.domains[0],topic=d.topics[0];assert.equal(d.name,'检索与 RAG');assert.equal(topic.name,'混合检索');assert.equal(library.catalog.domains.length,1);
  assert.equal(r.classificationMethod,'local');assert.equal(r.classificationReviewed,false);assert.match(r.classificationReason,/rrf/i);assert.ok(topic.nodes.some(n=>n.label==='RRF 融合'));assert.ok(topic.nodes.every(n=>n.label==='混合检索'||n.detail));
  await add(library,'混合检索的优化',hybrid);assert.equal(library.catalog.domains.length,1);assert.equal(d.topics.length,1);graphValid(library);
});
test('确认、手动换类和清空归类在重试、批量归类及重启后保留',async t=>{
  const {library,options}=await setup(t);const r=await add(library,'混合检索',hybrid);await library.updateResource(r.id,{classificationReviewed:true});const original=structuredClone(r.classifications);
  await library.retry(r.id);await library.jobs;assert.deepEqual(r.classifications,original);assert.equal(r.classificationMethod,'manual');
  const d=await library.addDomain({name:'个人知识',topicName:'检索实验'});const chosen=[{domainId:d.id,topicId:d.topics[0].id,nodeIds:[d.topics[0].nodes[0].id]}];
  await library.updateResource(r.id,{classifications:chosen});await library.retry(r.id);await library.jobs;await library.autoClassifyAll();assert.deepEqual(r.classifications,chosen);
  await library.updateResource(r.id,{classifications:[]});await library.retry(r.id);await library.jobs;assert.deepEqual(r.classifications,[]);assert.equal((await library.autoClassifyAll()).skipped,1);
  const next=await new Library(options).init();assert.equal(next.resource(r.id).classificationReviewed,true);assert.deepEqual(next.resource(r.id).classifications,[]);
  await next.reclassify(r.id);assert.equal(next.resource(r.id).classificationReviewed,false);assert.equal(next.resource(r.id).classifications.length,1);
});
test('改名和跨领域合并后资源节点关联仍有效，后续资源复用调整后的分类',async t=>{
  const {library}=await setup(t);const first=await add(library,'混合检索',hybrid),second=await add(library,'Agent 记忆系统',memory);
  const retrieval=library.catalog.domains.find(d=>d.name==='检索与 RAG'),agent=library.catalog.domains.find(d=>d.name==='Agent'),hybridTopic=retrieval.topics[0],memoryTopic=agent.topics[0];
  await library.renameCategory({kind:'domain',id:retrieval.id,name:'我的研究'});await library.renameCategory({kind:'topic',id:hybridTopic.id,name:'检索方案'});
  await add(library,'混合检索的新实验',hybrid);assert.equal(library.catalog.domains.length,2);assert.equal(retrieval.topics.length,1);
  await library.mergeCategory({kind:'topic',sourceId:memoryTopic.id,targetId:hybridTopic.id});assert.equal(second.classifications[0].topicId,hybridTopic.id);assert.equal(second.classifications[0].domainId,retrieval.id);assert.equal(second.classificationReviewed,true);
  const third=await add(library,'Agent 的长期记忆',memory);assert.equal(third.classifications[0].topicId,hybridTopic.id);assert.equal(agent.topics.length,0);assert.deepEqual(first.classifications[0].topicId,hybridTopic.id);graphValid(library);
});
test('领域合并能合并同名主题、去重资源归类和节点，迁移其他主题并保持文件完整',async t=>{
  const {library}=await setup(t);const r=await add(library,'Agent 记忆系统',memory),source=library.catalog.domains[0];
  const target=await library.addDomain({name:'知识系统',topicName:'记忆系统'});await library.addTopic({domainId:source.id,name:'实践方法'});
  const before=await readFile(library.resourceFile(r));await library.updateResource(r.id,{classifications:[...r.classifications,{domainId:target.id,topicId:target.topics[0].id,nodeIds:[target.topics[0].nodes[0].id]}]});
  await library.mergeCategory({kind:'domain',sourceId:source.id,targetId:target.id});assert.equal(library.catalog.domains.length,1);assert.equal(target.topics.length,2);assert.equal(r.classifications.length,1);assert.equal(r.classifications[0].domainId,target.id);assert.deepEqual(await readFile(library.resourceFile(r)),before);
  await add(library,'新的长期记忆设计',memory);assert.equal(library.catalog.domains.length,1);assert.equal(target.topics.length,2);graphValid(library);
  const snapshot=JSON.stringify(library.catalog);await assert.rejects(library.mergeCategory({kind:'domain',sourceId:target.id,targetId:target.id}),/不同/);await assert.rejects(library.renameCategory({kind:'topic',id:target.topics[0].id,name:'实践方法'}),/同名/);assert.equal(JSON.stringify(library.catalog),snapshot);
});
test('AI 等待期间用户更改归类，后续模型结果不会覆盖用户修改',async t=>{
  const {library}=await setup(t);let notify,release;const entered=new Promise(resolve=>notify=resolve),gate=new Promise(resolve=>release=resolve);library.settings.aiEnabled=true;
  library.aiSummary=async()=>{notify();await gate;return {summary:'模型生成的提要。',classifications:[],suggestion:suggestLocal('混合检索',hybrid,[])};};
  const r=await library.addText({title:'混合检索',text:hybrid});await entered;
  const d=await library.addDomain({name:'我的资料',topicName:'待研究'});const manual=[{domainId:d.id,topicId:d.topics[0].id,nodeIds:[d.topics[0].nodes[0].id]}];await library.updateResource(r.id,{classifications:manual});release();await library.jobs;
  assert.deepEqual(r.classifications,manual);assert.equal(library.catalog.domains.length,1);assert.equal(r.classificationMethod,'manual');
});
test('图谱合并处理不同主题的同名节点 ID，超出上限时整个合并被拒绝',async t=>{
  const {library}=await setup(t);const first=await library.addDomain({name:'领域一',topicName:'主题一'}),second=await library.addDomain({name:'领域二',topicName:'主题二'});
  for(const [d,label] of [[first,'第一节点'],[second,'第二节点']])await library.saveGraph({topicId:d.topics[0].id,nodes:[{id:'shared',label,keywords:[label],x:100,y:100}],edges:[]});
  const r=await add(library,'混合检索',hybrid);await library.updateResource(r.id,{classifications:[{domainId:first.id,topicId:first.topics[0].id,nodeIds:['shared']}]});
  await library.mergeCategory({kind:'topic',sourceId:first.topics[0].id,targetId:second.topics[0].id});assert.equal(second.topics[0].nodes.length,2);assert.notEqual(r.classifications[0].nodeIds[0],'shared');graphValid(library);
  const third=await library.addDomain({name:'领域三',topicName:'大主题'});
  const nodes=prefix=>Array.from({length:31},(_,i)=>({id:`${prefix}-${i}`,label:`${prefix} ${i}`,keywords:[prefix],x:100,y:100}));
  await library.saveGraph({topicId:second.topics[0].id,nodes:nodes('left'),edges:[]});await library.saveGraph({topicId:third.topics[0].id,nodes:nodes('right'),edges:[]});
  await library.renameCategory({kind:'topic',id:third.topics[0].id,name:second.topics[0].name});
  const before=JSON.stringify(library.catalog);await assert.rejects(library.mergeCategory({kind:'domain',sourceId:third.id,targetId:second.id}),/超出/);
  assert.equal(JSON.stringify(library.catalog),before);
  await assert.rejects(library.mergeCategory({kind:'topic',sourceId:third.topics[0].id,targetId:second.topics[0].id}),/超出/);assert.equal(JSON.stringify(library.catalog),before);
});
test('AI 可以建议新分类，但需提供正文中的证据，节点只能使用正文出现的词',async t=>{
  const {library}=await setup(t);const suggestion={domainName:'信息检索',topicName:'多路召回',evidence:hybrid,nodeNames:['BM25','RRF','不存在的节点']};
  assert.equal(validateAISuggestion({...suggestion,evidence:'伪造的不属于正文的引用句子。'},hybrid),null);assert.equal(validateAISuggestion(suggestion,hybrid).terms.length,2);
  const mock=http.createServer(async(req,res)=>{for await(const chunk of req){}res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({summary:'采用多路召回、融合和重排序的检索方案。',classifications:[],suggestedCategory:suggestion})}}]}));});await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>mock.close(resolve)));
  await library.saveSettings({aiEnabled:true,endpoint:`http://127.0.0.1:${mock.address().port}/v1`,model:'test'});const r=await add(library,'混合检索',hybrid);
  assert.equal(r.classificationMethod,'ai');assert.equal(library.catalog.domains.length,1);assert.equal(library.catalog.domains[0].name,'信息检索');assert.ok(!library.catalog.domains[0].topics[0].nodes.some(n=>n.label==='不存在的节点'));graphValid(library);
});
test('归类 API 可重新建议、确认和调整分类，确认后批量归类不会覆盖',async t=>{
  const {options}=await setup(t);const app=await startServer(options);t.after(()=>app.close());const r=await add(app.library,'混合检索',hybrid);
  async function call(route,method,body){const response=await fetch(app.url+route,{method,headers:{'x-zhiyu-request':'1','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.equal(response.status,200);return response.json();}
  await call(`/api/resources/${r.id}`,'PATCH',{classificationReviewed:true});assert.equal((await call('/api/auto-classify','POST')).skipped,1);
  await call(`/api/resources/${r.id}/classify`,'POST');assert.equal(r.classificationReviewed,false);
  const d=app.library.catalog.domains[0];await call('/api/categories','PATCH',{kind:'domain',id:d.id,name:'检索研究'});assert.equal(d.name,'检索研究');
  const target=await app.library.addDomain({name:'研发资料',topicName:'方案'});await call('/api/categories/merge','POST',{kind:'domain',sourceId:d.id,targetId:target.id});assert.equal(app.library.catalog.domains.length,1);assert.equal(r.classifications[0].domainId,target.id);graphValid(app.library);
});
