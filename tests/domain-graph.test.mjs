import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
const base=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(process.env.ZHIYU_TEST_PACKAGE_ROOT+path.sep):new URL('../',import.meta.url);
const {buildDomainGraph,domainRootId}=await import(new URL('public/domain-graph.js',base));
const {Library}=await import(new URL('server/library.mjs',base));
const {startServer}=await import(new URL('server/index.mjs',base));

test('领域概览包含全部细分领域，只根据实际共同资源连接细分领域',()=>{
  const domain={id:'agent',name:'Agent',topics:[{id:'memory',name:'记忆',nodes:[{},{}]},{id:'tools',name:'工具编排',nodes:[{}]},{id:'planning',name:'规划',nodes:[]}]};
  const resources=[{id:'one',classifications:[{domainId:'agent',topicId:'memory'},{domainId:'agent',topicId:'tools'},{domainId:'agent',topicId:'tools'}]},{id:'two',classifications:[{domainId:'agent',topicId:'tools'}]},{id:'other',classifications:[{domainId:'other-domain',topicId:'planning'}]}];
  const before=JSON.stringify(domain),graph=buildDomainGraph(domain,resources);
  assert.equal(graph.level,'domain');assert.deepEqual(graph.nodes.map(n=>n.id),['domain-agent','memory','tools','planning']);
  assert.deepEqual(graph.nodes.map(n=>n.resourceCount),[2,1,2,0]);
  assert.equal(graph.edges.filter(e=>e.label==='包含').length,3);
  assert.deepEqual(graph.edges.filter(e=>e.label!=='包含'),[{from:'memory',to:'tools',label:'共享 1 个资源'}]);
  assert.equal(JSON.stringify(domain),before);assert.equal(buildDomainGraph(null),null);
  assert.equal(buildDomainGraph({...domain,topics:[]},resources).nodes.length,1);
});

test('领域图的拖动位置跨重启保存，细分领域新增与改名不破坏对应节点',async t=>{
  const temp=await mkdtemp(path.join(os.tmpdir(),'zhiyu-domain-graph-'));t.after(()=>rm(temp,{recursive:true,force:true}));
  const options={dataDir:path.join(temp,'data'),resourceDir:path.join(temp,'resources')},library=await new Library(options).init();
  const domain=await library.addDomain({name:'Agent',topicName:'记忆'}),topic=domain.topics[0],originalTopic=structuredClone(topic);
  await library.updateDomainGraphNode({domainId:domain.id,nodeId:topic.id,x:532.25,y:317.5});
  await library.updateDomainGraphNode({domainId:domain.id,nodeId:domainRootId(domain.id),x:310,y:92});
  assert.deepEqual(topic,originalTopic);
  await library.renameCategory({kind:'topic',id:topic.id,name:'长期记忆'});await library.addTopic({domainId:domain.id,name:'工具编排'});
  const reopened=await new Library(options).init(),saved=reopened.catalog.domains[0],graph=buildDomainGraph(saved,reopened.catalog.resources),node=graph.nodes.find(n=>n.id===topic.id);
  assert.equal(node.label,'长期记忆');assert.equal(node.x,532.25);assert.equal(node.y,317.5);assert.equal(graph.nodes.length,3);
  const before=await readFile(reopened.file,'utf8');for(const bad of [{nodeId:'unknown',x:300,y:300},{nodeId:topic.id,x:-1,y:300},{nodeId:topic.id,x:500,y:Infinity}])await assert.rejects(reopened.updateDomainGraphNode({domainId:domain.id,...bad}));
  assert.equal(await readFile(reopened.file,'utf8'),before);
});

test('领域节点 API 只能保存当前领域里的节点，跨来源写入被拒绝',async t=>{
  const temp=await mkdtemp(path.join(os.tmpdir(),'zhiyu-domain-api-'));t.after(()=>rm(temp,{recursive:true,force:true}));
  const app=await startServer({dataDir:path.join(temp,'data'),resourceDir:path.join(temp,'resources')});t.after(()=>app.close());
  const domain=await app.library.addDomain({name:'知识领域',topicName:'细分领域'}),payload={domainId:domain.id,nodeId:domain.topics[0].id,x:451.5,y:280},headers={'x-zhiyu-request':'1','Content-Type':'application/json'};
  const response=await fetch(`${app.url}/api/domains/graph-node`,{method:'PATCH',headers,body:JSON.stringify(payload)});assert.equal(response.status,200);assert.equal((await response.json()).x,451.5);
  const denied=await fetch(`${app.url}/api/domains/graph-node`,{method:'PATCH',headers:{...headers,Origin:'https://other.example'},body:JSON.stringify({...payload,x:0})});assert.equal(denied.status,400);assert.equal(domain.overviewPositions[payload.nodeId].x,451.5);
});
