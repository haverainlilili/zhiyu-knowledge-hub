import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const base=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',base));
const {startServer}=await import(new URL('index.mjs',base));
const {addedDay}=await import(new URL('daily-notes-sync.mjs',base));
async function fixture(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-one-line-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')};return {options,library:await new Library(options).init()};}
async function article(library){const r=await library.addFile({filename:'Agent记忆.txt',buffer:Buffer.from('长期记忆保存跨任务的信息。通过按需检索和摘要压缩，减少智能体上下文占用。')});await library.jobs;return r;}
const note='记忆的关键是按需取回，而不是把所有信息放进上下文。';

test('个人总结独立持久化，不改自动摘要、原文、归类、已读与设置，重启可编辑和清空',async t=>{
  const {library,options}=await fixture(t),r=await article(library);assert.equal(r.oneLineSummary,'');
  await library.updateResource(r.id,{read:true,classificationReviewed:true});await library.saveSettings({aiEnabled:false,model:'local'});await library.saveWorkspace({topicCollapsed:true});
  const before=structuredClone(r),domains=structuredClone(library.catalog.domains),original=await readFile(library.resourceFile(r)),settings=await readFile(library.settingsFile),workspace=await readFile(library.workspaceFile);
  const syncFile=path.join(library.dailyNotesSync.directory,`${addedDay(r.createdAt)}.json`),sync=await readFile(syncFile);
  await library.updateResource(r.id,{oneLineSummary:`  ${note}\n `});assert.deepEqual({...r,oneLineSummary:''},before);assert.equal(r.oneLineSummary,note);assert.deepEqual(await readFile(syncFile),sync);
  const next=await new Library(options).init();assert.equal(next.resource(r.id).oneLineSummary,note);assert.equal((await next.content(r.id)).oneLineSummary,note);assert.equal(next.state().resources[0].oneLineSummary,note);assert.deepEqual(next.catalog.domains,domains);assert.deepEqual(await readFile(next.resourceFile(r)),original);assert.deepEqual(await readFile(next.settingsFile),settings);assert.deepEqual(await readFile(next.workspaceFile),workspace);
  await next.updateResource(r.id,{oneLineSummary:'取回记忆\n  比堆积记忆更重要。'});assert.equal(next.resource(r.id).oneLineSummary,'取回记忆 比堆积记忆更重要。');
  await next.updateResource(r.id,{oneLineSummary:''});assert.equal((await new Library(options).init()).resource(r.id).oneLineSummary,'');
  delete next.resource(r.id).oneLineSummary;await next.persist();const legacy=await new Library(options).init();assert.equal(legacy.resource(r.id).oneLineSummary,undefined);await legacy.updateResource(r.id,{oneLineSummary:note});assert.equal(legacy.resource(r.id).oneLineSummary,note);
});

test('重新处理、自动归类与 AI 重新生成不会覆盖个人总结，生成期间可保存最新个人理解',async t=>{
  const {library}=await fixture(t),r=await article(library);await library.updateResource(r.id,{oneLineSummary:note});
  await library.retry(r.id);await library.jobs;assert.equal(r.oneLineSummary,note);await library.reclassify(r.id);assert.equal(r.oneLineSummary,note);
  library.settings.aiEnabled=true;let notify,release;const started=new Promise(resolve=>notify=resolve),gate=new Promise(resolve=>release=resolve);
  library.aiSummary=async()=>{notify();await gate;return {summary:'文章讨论智能体的长期记忆。通过按需检索和摘要压缩减少上下文占用。',classifications:[]};};
  const generated=library.regenerateSummary(r.id);await started;const latest='记忆检索应该围绕当前任务选择相关信息。';await library.updateResource(r.id,{oneLineSummary:latest});release();await generated;
  assert.equal(r.oneLineSummary,latest);assert.equal(r.summaryMethod,'ai');assert.match(r.summary,/摘要压缩/);
  await library.updateResource(r.id,{summary:'用户补充的中文资源提要。'});assert.equal(r.oneLineSummary,latest);
});

test('API 只保存手写总结，错误类型与超长请求不会部分更改资源，跨来源写入被拒绝',async t=>{
  const {options}=await fixture(t),app=await startServer(options);t.after(()=>app.close());const r=await article(app.library),before=structuredClone(r);
  const patch=changes=>fetch(`${app.url}/api/resources/${r.id}`,{method:'PATCH',headers:{'x-zhiyu-request':'1','Content-Type':'application/json'},body:JSON.stringify(changes)});
  for(const value of [null,42,{text:note},'长'.repeat(201)]){const response=await patch({oneLineSummary:value,read:true,title:'不应该写入'});assert.equal(response.status,400);assert.deepEqual(r,before);}
  const text='<img src=x onerror=alert(1)> & "个人理解"';const response=await patch({oneLineSummary:text});assert.equal(response.status,200);assert.equal((await response.json()).oneLineSummary,text);assert.equal(r.summary,before.summary);assert.equal(r.summaryMethod,before.summaryMethod);assert.equal(r.classificationReviewed,before.classificationReviewed);
  const denied=await fetch(`${app.url}/api/resources/${r.id}`,{method:'PATCH',headers:{'x-zhiyu-request':'1',Origin:'https://unrelated.example','Content-Type':'application/json'},body:JSON.stringify({oneLineSummary:note})});assert.equal(denied.status,400);assert.equal(r.oneLineSummary,text);
});
