import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
const serverBase=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',serverBase));
const {startServer}=await import(new URL('index.mjs',serverBase));
const publicBase=new URL('../public/',serverBase);
const {workspaceDefaults,stageLayout}=await import(new URL('workspace-layout.js',publicBase));
async function setup(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-workspace-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};const library=await new Library(options).init();return {options,library};}
test('节点拖动和文字更新分别保存，重启保留小数坐标、连线和资源关联',async t=>{
  const {options,library}=await setup(t);const r=await library.addFile({filename:'memory.txt',buffer:Buffer.from('长期记忆保存跨任务的信息，通过按需检索降低上下文占用。')});await library.jobs;
  const topic=library.catalog.domains[0].topics[0],node=topic.nodes[0],edges=structuredClone(topic.edges),classes=structuredClone(r.classifications),summary=r.summary;
  await library.updateGraphNode({topicId:topic.id,nodeId:node.id,x:417.75,y:286.5});
  await library.updateGraphNode({topicId:topic.id,nodeId:node.id,label:'记忆检索',detail:'按需召回长期知识。'});
  assert.equal(node.x,417.75);assert.equal(node.y,286.5);assert.equal(node.label,'记忆检索');assert.equal(node.detail,'按需召回长期知识。');assert.ok(node.keywords.includes('记忆检索'));assert.equal(topic.structureEdited,true);assert.deepEqual(topic.edges,edges);assert.deepEqual(r.classifications,classes);assert.equal(r.summary,summary);
  const reopened=await new Library(options).init(),saved=reopened.catalog.domains[0].topics[0];assert.deepEqual(saved.nodes[0],node);assert.deepEqual(saved.edges,edges);assert.deepEqual(reopened.resource(r.id).classifications,classes);
  const before=JSON.stringify(saved);for(const bad of [{x:-1,label:'不能部分保存'},{y:Infinity},{label:''},{detail:'x'.repeat(1001)}])await assert.rejects(reopened.updateGraphNode({topicId:topic.id,nodeId:node.id,...bad}));assert.equal(JSON.stringify(saved),before);
});
test('资源栏与分隔宽度跨重启保留，不修改资源索引或模型设置',async t=>{
  const {library,options}=await setup(t);const before=await readFile(library.file,'utf8');
  await Promise.all([library.saveWorkspace({libraryCollapsed:true}),library.saveWorkspace({graphWidth:478.5})]);
  assert.deepEqual(library.state().workspace,{...workspaceDefaults(),libraryCollapsed:true,graphWidth:478.5});assert.equal(await readFile(library.file,'utf8'),before);assert.equal((await stat(library.workspaceFile)).mode&0o777,0o600);
  const reopened=await new Library(options).init();assert.deepEqual(reopened.state().workspace,{...workspaceDefaults(),libraryCollapsed:true,graphWidth:478.5});await reopened.saveWorkspace({graphWidth:null});assert.deepEqual(reopened.state().workspace,{...workspaceDefaults(),libraryCollapsed:true,graphWidth:null});
  const saved=await readFile(reopened.workspaceFile,'utf8');for(const bad of [{graphWidth:239},{graphWidth:1601},{libraryCollapsed:'true'},{apiKey:'cannot-save'}])await assert.rejects(reopened.saveWorkspace(bad));assert.equal(await readFile(reopened.workspaceFile,'utf8'),saved);
});
test('节点与布局 API 使用部分更新，拒绝其他来源写入',async t=>{
  const {options}=await setup(t),app=await startServer(options);t.after(()=>app.close());const domain=await app.library.addDomain({name:'自己的知识',topicName:'记忆'}),topic=domain.topics[0],node=topic.nodes[0];
  const headers={'x-zhiyu-request':'1','Content-Type':'application/json'};
  let response=await fetch(`${app.url}/api/graph/node`,{method:'PATCH',headers,body:JSON.stringify({topicId:topic.id,nodeId:node.id,x:532,y:317})});assert.equal(response.status,200);
  response=await fetch(`${app.url}/api/graph/node`,{method:'PATCH',headers,body:JSON.stringify({topicId:topic.id,nodeId:node.id,label:'语义记忆'})});assert.equal(response.status,200);assert.equal((await response.json()).x,532);
  response=await fetch(`${app.url}/api/workspace`,{method:'PATCH',headers,body:JSON.stringify({libraryCollapsed:true,graphWidth:466})});assert.equal(response.status,200);assert.deepEqual(await response.json(),{...workspaceDefaults(),libraryCollapsed:true,graphWidth:466});
  const denied=await fetch(`${app.url}/api/graph/node`,{method:'PATCH',headers:{...headers,Origin:'https://other.example'},body:JSON.stringify({topicId:topic.id,nodeId:node.id,x:0})});assert.equal(denied.status,400);assert.equal(node.x,532);
});

test('各栏和多个原文独立折叠，部分更新并发保存后跨重启保留，不改动资源与模型设置',async t=>{
  const {library,options}=await setup(t),a=await library.addFile({filename:'memory.txt',buffer:Buffer.from('长期记忆通过检索召回知识。')}),b=await library.addFile({filename:'tools.txt',buffer:Buffer.from('工具编排通过接口执行任务。')});await library.jobs;
  await library.saveSettings({aiEnabled:false,endpoint:'http://127.0.0.1:12345/v1',model:'existing-model',apiKey:'fixture-key'});
  const catalog=await readFile(library.file,'utf8'),settings=await readFile(library.settingsFile,'utf8');
  await Promise.all([library.saveWorkspace({domainCollapsed:true}),library.saveWorkspace({topicCollapsed:true}),library.saveWorkspace({graphCollapsed:true}),library.saveWorkspace({chatCollapsed:false}),library.saveWorkspace({collapsedReaders:[a.id,b.id]})]);
  const expected={...workspaceDefaults(),domainCollapsed:true,topicCollapsed:true,graphCollapsed:true,chatCollapsed:false,collapsedReaders:[a.id,b.id]};assert.deepEqual(library.state().workspace,expected);
  const reopened=await new Library(options).init();assert.deepEqual(reopened.state().workspace,expected);
  await reopened.saveWorkspace({graphCollapsed:false,collapsedReaders:[b.id]});assert.equal(reopened.workspace.domainCollapsed,true);assert.equal(reopened.workspace.topicCollapsed,true);assert.equal(reopened.workspace.chatCollapsed,false);assert.deepEqual(reopened.workspace.collapsedReaders,[b.id]);
  assert.equal(await readFile(library.file,'utf8'),catalog);assert.equal(await readFile(library.settingsFile,'utf8'),settings);
  const saved=await readFile(library.workspaceFile,'utf8');for(const bad of [{topicCollapsed:'true'},{graphCollapsed:null},{chatCollapsed:0},{collapsedReaders:['unknown']},{collapsedReaders:'all'},{domainCollapsed:false,apiKey:'never'}])await assert.rejects(reopened.saveWorkspace(bad));assert.equal(await readFile(library.workspaceFile,'utf8'),saved);assert.equal((await stat(library.workspaceFile)).mode&0o777,0o600);
});
test('折叠组合始终保留展开窄栏，单侧展开可获得空间，仅双侧展开可拖动分隔',()=>{
  let layout=stageLayout({graphCollapsed:false,readerCount:2,collapsedReaderCount:1,graphWidth:450},900);assert.equal(layout.divider,true);assert.equal(layout.onlyRails,false);assert.equal(layout.columns,'450px 8px minmax(320px,1fr)');
  layout=stageLayout({graphCollapsed:true,readerCount:2,collapsedReaderCount:1,graphWidth:450},900);assert.equal(layout.divider,false);assert.equal(layout.columns,'48px 0px minmax(320px,1fr)');assert.equal(layout.minWidth,368);
  layout=stageLayout({graphCollapsed:false,readerCount:2,collapsedReaderCount:2},900);assert.equal(layout.divider,false);assert.equal(layout.columns,'minmax(240px,1fr) 0px 96px');assert.equal(layout.onlyRails,false);
  layout=stageLayout({graphCollapsed:true,readerCount:2,collapsedReaderCount:2},900);assert.equal(layout.onlyRails,true);assert.equal(layout.columns,'48px 0px 96px');assert.equal(layout.minWidth,144);
  layout=stageLayout({graphCollapsed:true,readerCount:0,collapsedReaderCount:0},900);assert.equal(layout.onlyRails,true);assert.equal(layout.minWidth,48);
  layout=stageLayout({graphCollapsed:false,readerCount:1,collapsedReaderCount:0,graphWidth:1200},568);assert.equal(layout.width,240);assert.equal(layout.minWidth,568);
});
