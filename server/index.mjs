import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { Library, MAX_BYTES } from './library.mjs';
import {FormattedReader,pageCSP} from './reader.mjs';
import {LibraryChat} from './chat.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
export async function readBody(req,limit=1024*1024){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)throw new Error(`请求超过大小限制（${Math.round(limit/1024/1024)} MB）。`);chunks.push(chunk);}return Buffer.concat(chunks);}
const json=(res,data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
async function streamFile(req,res,file,mime,disposition){
  const info=await stat(file);const headers={'Content-Type':mime,'Content-Length':info.size,'Accept-Ranges':'bytes','Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff',...(disposition?{'Content-Disposition':disposition}:{})};
  const range=req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if(range){const start=range[1]?Number(range[1]):Math.max(0,info.size-Number(range[2]));const end=range[1]?(range[2]?Math.min(Number(range[2]),info.size-1):info.size-1):info.size-1;if(start>=info.size||end<start){res.writeHead(416,{'Content-Range':`bytes */${info.size}`});res.end();return;}res.writeHead(206,{...headers,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${info.size}`});createReadStream(file,{start,end}).on('error',()=>res.destroy()).pipe(res);return;}
  res.writeHead(200,headers);createReadStream(file).on('error',()=>res.destroy()).pipe(res);
}

export async function startServer({port=0,dataDir=path.join(root,'.local'),resourceDir=path.join(root,'resources'),revealPath,openArticle}={}){
  const library=await new Library({dataDir,resourceDir}).init(),reader=new FormattedReader(library),chat=await new LibraryChat(library).init();let address;
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    const expected=`127.0.0.1:${address.port}`;
    if(![expected,`localhost:${address.port}`].includes(req.headers.host)){json(res,{error:'无效的本机请求。'},403);return;}
    const url=new URL(req.url,`http://${expected}`);const route=url.pathname;
    try{
      if(req.method!=='GET'&&req.method!=='HEAD'){
        if(req.headers['x-zhiyu-request']!=='1')throw new Error('无效请求，请从知屿界面操作。');
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw new Error('不接受来自其他页面的操作请求。');
      }
      if(route==='/api/state'&&req.method==='GET'){json(res,library.state());return;}
      if(route==='/api/trash'&&req.method==='GET'){json(res,{resources:library.trash()});return;}
      if(route==='/api/chat'&&req.method==='GET'){json(res,chat.list());return;}
      if(route==='/api/chat'&&req.method==='POST'){json(res,await chat.reply(JSON.parse((await readBody(req,64*1024)).toString())));return;}
      const chatMatch=route.match(/^\/api\/chat\/([\w-]+)$/);
      if(chatMatch&&req.method==='GET'){json(res,chat.conversation(chatMatch[1]));return;}
      if(chatMatch&&req.method==='DELETE'){json(res,await chat.remove(chatMatch[1]));return;}
      if(route==='/api/import-url'&&req.method==='POST'){const data=JSON.parse((await readBody(req)).toString());json(res,await library.addUrl(data.url),202);return;}
      if(route==='/api/import-text'&&req.method==='POST'){json(res,await library.addText(JSON.parse((await readBody(req,3*1024*1024)).toString())),202);return;}
      if(route==='/api/import-file'&&req.method==='POST'){
        const filename=decodeURIComponent(String(req.headers['x-file-name']||'resource'));const buffer=await readBody(req,MAX_BYTES);
        json(res,await library.addFile({filename,mime:req.headers['x-file-type'],buffer}),202);return;
      }
      if(route==='/api/settings'&&req.method==='PUT'){json(res,await library.saveSettings(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/graph'&&req.method==='PUT'){json(res,await library.saveGraph(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/graph/node'&&req.method==='PATCH'){json(res,await library.updateGraphNode(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/domains/graph-node'&&req.method==='PATCH'){json(res,await library.updateDomainGraphNode(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/workspace'&&req.method==='PATCH'){json(res,await library.saveWorkspace(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/domains'&&req.method==='POST'){json(res,await library.addDomain(JSON.parse((await readBody(req)).toString())),201);return;}
      if(route==='/api/topics'&&req.method==='POST'){json(res,await library.addTopic(JSON.parse((await readBody(req)).toString())),201);return;}
      if(route==='/api/auto-classify'&&req.method==='POST'){json(res,await library.autoClassifyAll());return;}
      if(route==='/api/categories'&&req.method==='PATCH'){json(res,await library.renameCategory(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/categories/merge'&&req.method==='POST'){json(res,await library.mergeCategory(JSON.parse((await readBody(req)).toString())));return;}
      if(route==='/api/reveal'&&req.method==='POST'){
        const data=JSON.parse((await readBody(req)).toString());const target=data.id?library.resourceFile(library.resource(data.id)):resourceDir;
        if(revealPath)await revealPath(target,Boolean(data.id));else spawn(process.platform==='darwin'?'open':process.platform==='win32'?'explorer':'xdg-open',[data.id?path.dirname(target):target],{stdio:'ignore'}).on('error',()=>{});
        json(res,{ok:true});return;
      }
      const assetMatch=route.match(/^\/api\/resources\/([\w-]+)\/assets\/([a-f0-9]{64})$/);
      if(assetMatch&&['GET','HEAD'].includes(req.method)){library.resource(assetMatch[1]);const item=await reader.asset(assetMatch[1],assetMatch[2]);res.setHeader('Access-Control-Allow-Origin','*');await streamFile(req,res,item.file,item.mime);return;}
      const match=route.match(/^\/api\/resources\/([\w-]+)(?:\/(file|download|retry|summary|browser|classify|page|page-refresh|restore))?$/);
      if(match){
        const [,id,action]=match;
        if(action==='restore'&&req.method==='POST'){json(res,await library.restoreResource(id));return;}
        if(!action&&req.method==='DELETE'){json(res,await library.deleteResource(id));return;}
        library.resource(id);
        if(!action&&req.method==='GET'){json(res,await library.content(id));return;}
        if(!action&&req.method==='PATCH'){json(res,await library.updateResource(id,JSON.parse((await readBody(req)).toString())));return;}
        if(action==='retry'&&req.method==='POST'){json(res,await library.retry(id),202);return;}
        if(action==='summary'&&req.method==='POST'){json(res,await library.regenerateSummary(id));return;}
        if(action==='classify'&&req.method==='POST'){json(res,await library.reclassify(id));return;}
        if(action==='page'&&['GET','HEAD'].includes(req.method)){const html=await reader.page(id);res.setHeader('Content-Security-Policy',pageCSP);res.setHeader('Referrer-Policy','no-referrer');res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'});res.end(req.method==='HEAD'?undefined:html);return;}
        if(action==='page-refresh'&&req.method==='POST'){await reader.page(id,{refresh:true});json(res,{ok:true});return;}
        if(action==='browser'&&req.method==='POST'){
          const r=library.resource(id);if(!openArticle)throw new Error('此功能需要使用桌面版。可在微信中复制正文，再使用“粘贴正文”。');
          const source=new URL(r.sourceUrl||'');if(source.protocol!=='https:'||source.hostname!=='mp.weixin.qq.com')throw new Error('此入口用于微信公众号文章。');
          await openArticle(r);json(res,{ok:true});return;
        }
        if(['file','download'].includes(action)&&req.method==='GET'){
          const r=library.resource(id);const safeInline=/^(application\/pdf|image\/(png|jpeg|gif|webp|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/.test(r.mime);
          const attachment=action==='download'||!safeInline;
          await streamFile(req,res,library.resourceFile(r),attachment?'application/octet-stream':r.mime,`${attachment?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(r.filename)}`);return;
        }
      }
      if(route.startsWith('/api/')){json(res,{error:'没有找到此操作。'},404);return;}
      if(req.method!=='GET'&&req.method!=='HEAD'){json(res,{error:'不支持此请求。'},405);return;}
      const name=route==='/'?'index.html':decodeURIComponent(route).slice(1);const file=path.resolve(root,'public',name);
      if(!file.startsWith(path.join(root,'public')+path.sep))throw new Error('无效路径。');
      const body=await readFile(file);
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; object-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
      res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(req.method==='HEAD'?undefined:body);
    }catch(error){if(res.headersSent){res.destroy();return;}json(res,{error:error.code==='ENOENT'?'文件不存在或已被移走。':error.message},error.code==='ENOENT'?404:400);}
  });
  server.requestTimeout=120000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});address=server.address();
  return {server,library,chat,url:`http://127.0.0.1:${address.port}`,close:()=>new Promise(resolve=>server.close(resolve))};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const app=await startServer({port:Number(process.env.PORT||4317),dataDir:process.env.ZHIYU_DATA_DIR||path.join(root,'.local'),resourceDir:process.env.ZHIYU_RESOURCE_DIR||path.join(root,'resources')});
  console.log(`知屿已启动：${app.url}\n资源目录：${app.library.resourceDir}`);
  process.on('SIGINT',()=>{app.server.close();process.exit(0);});
}
