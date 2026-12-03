import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const base=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',base));
const {startServer}=await import(new URL('index.mjs',base));
const {retrieveResources}=await import(new URL('chat.mjs',base));
const {addedDay}=await import(new URL('daily-notes-sync.mjs',base));
async function setup(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-delete-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};return {options,library:await new Library(options).init()};}
async function article(library,filename='记忆.txt'){const r=await library.addFile({filename,buffer:Buffer.from('长期记忆通过按需检索召回知识。摘要压缩减少上下文占用。')});await library.jobs;return r;}
async function snapshot(library,r){return JSON.parse(await readFile(path.join(library.dailyNotesSync.directory,`${addedDay(r.createdAt)}.json`),'utf8'));}

test('删除移出资源库、AI 检索与每日笔记，重启仍可恢复原文、手写总结、已读和归类',async t=>{
  const {library,options}=await setup(t),r=await article(library),other=await article(library,'其他.txt');await library.updateResource(r.id,{read:true,oneLineSummary:'记忆是按需取回，而不是无限堆积。',classificationReviewed:true});
  const before=JSON.parse(JSON.stringify(r)),domains=structuredClone(library.catalog.domains),bytes=await readFile(library.resourceFile(r));assert.ok((await retrieveResources(library,'长期记忆', [r.id])).length);
  const removed=await library.deleteResource(r.id);assert.equal(removed.id,r.id);assert.throws(()=>library.resource(r.id),/没有找到/);assert.equal(library.state().trashCount,1);assert.equal(library.state().resources.length,1);assert.equal(library.resource(other.id),other);assert.deepEqual(library.catalog.domains,domains);assert.deepEqual(await readFile(library.resourceFile(r)),bytes);assert.deepEqual(await retrieveResources(library,'长期记忆',[r.id]),[]);assert.deepEqual((await snapshot(library,r)).resources.map(r=>r.id),[other.id]);
  const reopened=await new Library(options).init();assert.throws(()=>reopened.resource(r.id));assert.equal(reopened.trash()[0].id,r.id);const restored=await reopened.restoreResource(r.id);assert.deepEqual(restored.resource,before);assert.equal(restored.classificationChanged,false);assert.equal(reopened.state().trashCount,0);assert.deepEqual(reopened.catalog.domains,domains);assert.equal((await reopened.content(r.id)).text,'长期记忆通过按需检索召回知识。摘要压缩减少上下文占用。');assert.deepEqual(await readFile(reopened.resourceFile(r)),bytes);assert.ok((await snapshot(reopened,r)).resources.some(item=>item.id===r.id));assert.deepEqual((await new Library(options).init()).resource(r.id),before);
});

test('忙碌资源禁止删除，重复操作串行处理，保存失败恢复内存中的资源和回收站',async t=>{
  const {library}=await setup(t),r=await article(library);library.active.add(r.id);await assert.rejects(library.deleteResource(r.id),/正在处理/);library.active.delete(r.id);assert.equal(library.resource(r.id),r);assert.equal(library.trash().length,0);
  const persist=library.persist;library.persist=async()=>{throw new Error('磁盘不可写');};await assert.rejects(library.deleteResource(r.id),/磁盘不可写/);assert.equal(library.resource(r.id),r);assert.equal(library.trash().length,0);library.persist=persist;
  const outcomes=await Promise.allSettled([library.deleteResource(r.id),library.deleteResource(r.id)]);assert.deepEqual(outcomes.map(r=>r.status),['fulfilled','rejected']);assert.equal(library.trash().length,1);
  library.persist=async()=>{throw new Error('磁盘不可写');};await assert.rejects(library.restoreResource(r.id),/磁盘不可写/);assert.throws(()=>library.resource(r.id));assert.equal(library.trash().length,1);library.persist=persist;
  await library.restoreResource(r.id);await assert.rejects(library.restoreResource(r.id),/回收站中没有/);assert.equal(library.catalog.resources.filter(item=>item.id===r.id).length,1);
});

test('回收站期间分类或节点变更，恢复只关联仍存在的结构，不重新生成摘要',async t=>{
  const {library}=await setup(t),r=await article(library);await library.updateResource(r.id,{oneLineSummary:'自己的理解。'});await library.deleteResource(r.id);library.catalog.domains=[];await library.persist();let aiCalls=0;library.aiSummary=async()=>{aiCalls++;throw new Error('不应调用');};
  const restored=await library.restoreResource(r.id);assert.deepEqual(restored.resource.classifications,[]);assert.equal(restored.classificationChanged,true);assert.equal(restored.resource.oneLineSummary,'自己的理解。');assert.equal(restored.resource.summary,r.summary);assert.equal(aiCalls,0);
});

test('删除与恢复 API 拒绝跨来源写入，删除后不可打开内容和缓存，最后一项删除写空快照',async t=>{
  const {options}=await setup(t),app=await startServer(options);t.after(()=>app.close());const r=await article(app.library),url=`${app.url}/api/resources/${r.id}`,headers={'x-zhiyu-request':'1'};
  assert.equal((await fetch(url,{method:'DELETE'})).status,400);assert.equal((await fetch(url,{method:'DELETE',headers:{...headers,Origin:'https://other.example'}})).status,400);assert.equal(app.library.state().resources.length,1);
  const response=await fetch(url,{method:'DELETE',headers});assert.equal(response.status,200);assert.equal((await response.json()).id,r.id);assert.deepEqual((await snapshot(app.library,r)).resources,[]);
  for(const suffix of ['', '/file','/download','/page',`/assets/${'a'.repeat(64)}`])assert.equal((await fetch(url+suffix)).status,400);
  const trash=await (await fetch(`${app.url}/api/trash`)).json();assert.deepEqual(Object.keys(trash.resources[0]).sort(),['deletedAt','id','title']);assert.equal((await fetch(url+'/restore',{method:'POST',headers:{...headers,Origin:'https://other.example'}})).status,400);assert.equal((await fetch(url+'/restore',{method:'POST',headers})).status,200);assert.equal((await fetch(url)).status,200);assert.equal((await snapshot(app.library,r)).resources.length,1);
});
