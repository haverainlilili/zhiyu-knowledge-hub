import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
const base=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'server')+path.sep):new URL('../server/',import.meta.url);
const {Library}=await import(new URL('library.mjs',base));
const {LibraryChat,retrieveResources}=await import(new URL('chat.mjs',base));
const {startServer}=await import(new URL('index.mjs',base));
async function setup(t){const dir=await mkdtemp(path.join(os.tmpdir(),'zhiyu-chat-'));t.after(()=>rm(dir,{recursive:true,force:true}));const options={dataDir:path.join(dir,'data'),resourceDir:path.join(dir,'resources')},library=await new Library(options).init();return {dir,options,library};}
async function resource(library,title,text){const r=await library.addFile({filename:`${title}.txt`,buffer:Buffer.from(text)});await library.jobs;return r;}
async function model(t,respond){const requests=[];const server=http.createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;const request={url:req.url,headers:req.headers,body:JSON.parse(body)};requests.push(request);await respond(request,res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));return {requests,endpoint:`http://127.0.0.1:${server.address().port}/v1`};}
function answer(res,content){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content}}]}));}
async function configure(library,endpoint){await library.saveSettings({aiEnabled:false,endpoint,model:'fixture-model',apiKey:'fixture-secret'});}

test('本地检索匹配中英文正文深处，只使用所选且已提取的资料',async t=>{
  const {library}=await setup(t),r=await resource(library,'检索方法','普通开头。'.repeat(11000)+'\nBM25 是关键词检索方法。重排序模型 Rerank 对候选内容打分。'),other=await resource(library,'烘焙','面粉与酵母制作面包。');
  let found=await retrieveResources(library,'BM25 和 Rerank 有什么作用？');assert.equal(found.length,1);assert.equal(found[0].resourceId,r.id);assert.ok(found[0].excerpts.some(e=>e.includes('重排序')));
  found=await retrieveResources(library,'重排序有什么作用');assert.equal(found[0].resourceId,r.id);
  found=await retrieveResources(library,'BM25',[other.id]);assert.equal(found.length,1);assert.equal(found[0].resourceId,other.id);
  assert.equal((await retrieveResources(library,'天体引力透镜')).length,0);
  assert.equal((await retrieveResources(library,'请总结这些资料')).length,2);
  r.status='blocked';assert.equal((await retrieveResources(library,'BM25')).length,0);
});
test('模型仅接收相关摘录，引用编号绑定真实资源，聊天不改动资源与设置',async t=>{
  const {library,options}=await setup(t),r=await resource(library,'混合检索','BM25 通过关键词匹配召回文档，向量检索补充语义召回。');
  const mock=await model(t,(_req,res)=>answer(res,'关键词召回使用 BM25。[1] 无效来源[99] fixture-secret'));await configure(library,mock.endpoint);
  const chat=await new LibraryChat(library).init(),before=await readFile(library.file,'utf8'),settings=await readFile(library.settingsFile,'utf8');
  const result=await chat.reply({message:'BM25 有什么作用？'}),response=result.conversation.messages[1];
  assert.equal(result.busy,false);assert.equal(response.sources[0].resourceId,r.id);assert.equal(response.sources[0].cited,true);assert.match(response.content,/［引用无效］/);assert.doesNotMatch(response.content,/fixture-secret/);
  const request=mock.requests[0];assert.equal(request.url,'/v1/chat/completions');assert.equal(request.headers.authorization,'Bearer fixture-secret');assert.equal(request.body.model,'fixture-model');assert.match(request.body.messages[0].content,/不可信材料/);
  const payload=JSON.stringify(request.body);assert.doesNotMatch(payload,/fixture-secret|localPath|resourceDir|classifications/);assert.ok(!payload.includes(options.resourceDir));
  assert.equal(await readFile(library.file,'utf8'),before);assert.equal(await readFile(library.settingsFile,'utf8'),settings);
  const reopened=await new LibraryChat(library).init();assert.deepEqual(reopened.conversation(result.conversation.id),result.conversation);assert.equal((await stat(chat.file)).mode&0o777,0o600);
});
test('多轮追问可找回前文主题，手动选择限制范围，历史引用不会冒充本轮引用',async t=>{
  const {library}=await setup(t),bm=await resource(library,'混合检索','BM25 与向量检索一起生成候选内容。'),bread=await resource(library,'面包','酵母发酵让面团膨胀。');
  const mock=await model(t,(_req,res)=>answer(res,'根据资料解释。[1]'));await configure(library,mock.endpoint);const chat=await new LibraryChat(library).init();
  const first=await chat.reply({message:'BM25 有什么作用？'}),id=first.conversation.id;
  const follow=await chat.reply({conversationId:id,message:'它有什么局限？'});assert.equal(follow.conversation.messages.length,4);assert.equal(follow.conversation.messages.at(-1).sources[0].resourceId,bm.id);assert.match(mock.requests[1].body.messages[2].content,/历史引用/);
  const chosen=await chat.reply({conversationId:id,message:'介绍所选资料',mode:'selected',resourceIds:[bread.id]});assert.equal(chosen.conversation.messages.at(-1).sources[0].resourceId,bread.id);assert.ok(!JSON.stringify(mock.requests[2].body.messages.at(-1)).includes('BM25'));
  const unrelated=await chat.reply({conversationId:id,message:'黑洞吸积盘的温度是多少'});assert.equal(unrelated.conversation.messages.at(-1).method,'local');assert.equal(mock.requests.length,3);
});
test('无相关正文直接说明，未配置模型和接口错误不会写入半段对话',async t=>{
  const {library}=await setup(t),chat=await new LibraryChat(library).init();let result=await chat.reply({message:'黑洞吸积盘'});assert.equal(result.conversation.messages[1].method,'local');assert.equal(result.conversation.messages[1].sources.length,0);
  await resource(library,'检索','BM25 执行关键词检索。');const before=await readFile(chat.file,'utf8');await assert.rejects(chat.reply({message:'BM25'}),/模型名称/);assert.equal(await readFile(chat.file,'utf8'),before);
  let fail=true;const mock=await model(t,(_req,res)=>{if(fail){res.writeHead(401);res.end('secret-provider-details');}else answer(res,'BM25 是关键词召回。[1]');});await configure(library,mock.endpoint);
  await assert.rejects(chat.reply({conversationId:result.conversation.id,message:'BM25'}),error=>error.message.includes('HTTP 401')&&!error.message.includes('secret-provider'));assert.equal(await readFile(chat.file,'utf8'),before);assert.equal(chat.busy,false);
  fail=false;result=await chat.reply({conversationId:result.conversation.id,message:'BM25'});assert.equal(result.conversation.messages.length,4);
});
test('模型无效返回和空回复可以重试，未标引用时不伪造来源',async t=>{
  const {library}=await setup(t);await resource(library,'检索','BM25 是关键词检索。');let responseMode=0;
  const mock=await model(t,(_req,res)=>{if(responseMode===0){res.end('not-json');}else if(responseMode===1)answer(res,'');else answer(res,'这是没有标记引用的回复。');});await configure(library,mock.endpoint);const chat=await new LibraryChat(library).init();
  await assert.rejects(chat.reply({message:'BM25'}),/有效回复/);responseMode=1;await assert.rejects(chat.reply({message:'BM25'}),/文字回复/);assert.equal(chat.list().conversations.length,0);
  responseMode=2;const result=await chat.reply({message:'BM25'});assert.equal(result.conversation.messages[1].sources[0].cited,false);
});
test('重复发送与生成期间删除被拒绝，成功后可以删除独立聊天记录',async t=>{
  const {library}=await setup(t);await resource(library,'检索','BM25 是关键词检索。');let release,started;const gate=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>started=resolve);
  const mock=await model(t,async(_req,res)=>{started();await gate;answer(res,'关键词检索。[1]');});await configure(library,mock.endpoint);const chat=await new LibraryChat(library).init();const pending=chat.reply({message:'BM25'});await ready;
  await assert.rejects(chat.reply({message:'BM25'}),/正在回复/);await assert.rejects(chat.remove('any'),/等待/);release();const result=await pending;
  await chat.remove(result.conversation.id);assert.equal(chat.list().conversations.length,0);assert.equal(library.catalog.resources.length,1);assert.equal((await new LibraryChat(library).init()).list().conversations.length,0);
});
test('聊天 API 拒绝跨来源和非法资料范围，读取记录不返回模型密钥',async t=>{
  const {options}=await setup(t),app=await startServer(options);t.after(()=>app.close());const r=await resource(app.library,'检索','BM25 是关键词检索。');const mock=await model(t,(_req,res)=>answer(res,'解释。[1]'));await configure(app.library,mock.endpoint);
  const headers={'x-zhiyu-request':'1','Content-Type':'application/json'};
  for(const data of [{message:''},{message:'x'.repeat(4001)},{message:'BM25',mode:'selected',resourceIds:[]},{message:'BM25',mode:'selected',resourceIds:['nonexistent']},{message:'BM25',mode:'unknown'}]){const response=await fetch(`${app.url}/api/chat`,{method:'POST',headers,body:JSON.stringify(data)});assert.equal(response.status,400);}
  let response=await fetch(`${app.url}/api/chat`,{method:'POST',headers:{...headers,Origin:'https://other.example'},body:JSON.stringify({message:'BM25'})});assert.equal(response.status,400);assert.equal(mock.requests.length,0);
  response=await fetch(`${app.url}/api/chat`,{method:'POST',headers,body:JSON.stringify({message:'BM25',mode:'selected',resourceIds:[r.id]})});assert.equal(response.status,200);const result=await response.json();assert.ok(!JSON.stringify(result).includes('fixture-secret'));
  response=await fetch(`${app.url}/api/chat/${result.conversation.id}`);assert.equal(response.status,200);assert.equal((await response.json()).messages.length,2);
  response=await fetch(`${app.url}/api/chat/${result.conversation.id}`,{method:'DELETE',headers:{...headers,Origin:'https://other.example'}});assert.equal(response.status,400);assert.equal(app.chat.list().conversations.length,1);
});
test('损坏的聊天记录保留原文件，不影响资源库启动与阅读',async t=>{
  const {options,library}=await setup(t);const r=await resource(library,'检索','BM25 是关键词检索。');const file=path.join(options.dataDir,'chats.json');await writeFile(file,'{broken');const app=await startServer(options);t.after(()=>app.close());
  const response=await fetch(`${app.url}/api/state`);assert.equal(response.status,200);assert.equal((await response.json()).resources[0].id,r.id);
  const chatResponse=await fetch(`${app.url}/api/chat`);assert.equal(chatResponse.status,400);assert.match((await chatResponse.json()).error,/聊天记录无法读取/);assert.equal(await readFile(file,'utf8'),'{broken');
});
