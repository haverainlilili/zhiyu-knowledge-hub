import {mkdir,readFile,readdir,lstat,writeFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isChineseSummary} from './extract.mjs';

const MAX_FILE_BYTES=10*1024*1024,MAX_RESOURCES=10000;
const dayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const pendingStates=new Set(['queued','downloading','processing']);
export function addedDay(value){const date=new Date(value);if(typeof value!=='string'||!Number.isFinite(date.getTime()))throw new Error('资源的首次添加时间无效，未覆盖同步文件。');return dayFormatter.format(date);}
function timestamp(value){const date=new Date(value);return Number.isFinite(date.getTime())?date.toISOString():null;}
function privateText(value,secrets=[]){
  let text=String(value||'');for(const secret of secrets)if(secret)text=text.split(secret).join('[已隐藏]');
  return text.replace(/\bsk[-_](?:proj[-_])?[\w-]{12,}\b/g,'[已隐藏]')
    .replace(/\bBearer\s+[\w.+/=-]{8,}/gi,'Bearer [已隐藏]')
    .replace(/\b(API[_ -]?KEY|access[_ -]?token|password|secret|authorization)\s*[:=]\s*["']?[^\s"'，。;]+/gi,'$1 [已隐藏]')
    .replace(/file:\/\/\/[^\s"'<>，。;]+|\/(?:Users|home|tmp|var|private|Volumes|etc|opt|mnt|root)\/[^\s"'<>，。;]+|[A-Za-z]:\\[^\s"'<>，。;]+/g,'[本地路径]');
}
function compact(value,limit,secrets){return privateText(value,secrets).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').replace(/\s+/g,' ').trim().slice(0,limit);}
function clause(value){return value.replace(/(?<=[\p{L}\p{N}])[.](?=[\p{L}\p{N}])/gu,'．').replace(/[。！？.!?]+/g,'，').replace(/[，,;；\s]+$/g,'').trim();}
function summaryCandidates(value,secrets){
  return privateText(value,secrets).replace(/```[\s\S]*?```/g,' ').replace(/https?:\/\/[^\s"'<>，。]+/g,' ').replace(/!\[[^\]]*\]\([^)]*\)/g,' ').replace(/\[([^\]]*)\]\([^)]*\)/g,'$1')
    .split(/(?<=[。！？])\s*|\n+/).map(s=>s.replace(/^#{1,6}\s*|^【(?:摘要|总结|提要)】\s*/g,'').trim())
    .filter(s=>s.length>=6&&s.length<=600&&isChineseSummary(s)&&!/^(?:import |from |def |class |return |const |let |var |#|\s*[{}\[\]])/.test(s)&&!/[{}]|(?:\w+\.){2,}\w+\(/.test(s)&&!/(?:我|你|我们)(?:已|已经)(?:读完|阅读|掌握|学会)/.test(s));
}
export function twoSentenceSummary(resource,{text='',secrets=[]}={}){
  if(pendingStates.has(resource.status))return {summary:'',summaryStatus:'pending'};
  if(!resource.summary?.trim()||resource.summaryMethod==='metadata')return {summary:'',summaryStatus:'unavailable'};
  const fromSummary=summaryCandidates(resource.summary,secrets);
  const candidates=resource.summaryMethod==='extractive'?[...fromSummary,...summaryCandidates(text.slice(0,50000),secrets)]:fromSummary;
  if(!candidates.length)return {summary:'',summaryStatus:'unavailable'};
  const rawTitle=clause(compact(resource.title,180,secrets));
  const title=/\p{Script=Han}/u.test(rawTitle)?rawTitle:'这份资料的主题';
  const translatedTopic=!/\p{Script=Han}/u.test(rawTitle)&&fromSummary.some(s=>s!==fromSummary[0])?clause(compact(fromSummary[0],550,secrets)):null;
  const terms=title.match(/[A-Za-z][A-Za-z0-9_-]{2,}|[\p{Script=Han}]{2,8}/gu)||[];
  const ranked=candidates.filter(s=>!translatedTopic||s!==fromSummary[0]).map((s,i)=>({s,i,score:(s.match(/核心|结合|采用|方法|提出|建议|结果|结论|解决|发现|证明|因此|所以/g)||[]).length*6+(s.match(/通过/g)||[]).length+Math.min(3,terms.reduce((n,w)=>n+(s.toLowerCase().includes(w.toLowerCase())?1:0),0))}));
  ranked.sort((a,b)=>b.score-a.score||a.i-b.i);
  let detail=clause(compact(ranked[0].s,550,secrets)).replace(/^(?:(?:文章|本文|资料|提要)(?:指出|介绍|认为|说明|提出)|核心(?:观点|方法|结论|内容)?(?:是|为))[：:,，]?\s*/,'');
  if(!detail)return {summary:'',summaryStatus:'unavailable'};
  return {summary:translatedTopic?`${translatedTopic}。${detail}。`:`资料讨论${title}。核心内容是${detail}。`,summaryStatus:'ready'};
}
function publicUrl(value,secrets){
  if(!value)return null;
  try{const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;
    for(const [key,val] of [...url.searchParams])if(/^(?:api[_-]?key|access[_-]?token|token|password|secret|authorization|key)$/i.test(key)||secrets.some(s=>s&&val.includes(s)))url.searchParams.delete(key);
    if(secrets.some(s=>s&&decodeURIComponent(url.href).includes(s)))return null;
    return url.href.length<=2048?url.href:null;
  }catch{return null;}
}
function categories(resource,domains,secrets){
  return [...new Set((resource.classifications||[]).map(c=>{const d=domains.find(d=>d.id===c.domainId),t=d?.topics.find(t=>t.id===c.topicId);return d&&t?compact(`${d.name} / ${t.name}`,120,secrets):null;}).filter(Boolean))].slice(0,10);
}
const withoutUpdate=record=>{const {updatedAt,...data}=record;return data;};

export class DailyNotesSync {
  constructor({dataDir,resourceDir,now=()=>new Date().toISOString()}){
    this.directory=path.join(dataDir,'sync','daily-notes','v1');this.resourceDir=resourceDir;this.now=now;this.initialized=false;this.days=new Set();this.previous=new Map();this.canonical=new Map();this.summaryCache=new Map();
    this.status={status:'pending',directory:this.directory,lastExportedAt:null,dateCount:0,resourceCount:0,error:null};
  }
  async init(){
    if(this.initialized)return;
    await mkdir(this.directory,{recursive:true,mode:0o700});
    for(const name of await readdir(this.directory)){
      const match=name.match(/^(\d{4}-\d{2}-\d{2})\.json$/);if(!match)continue;const day=match[1];
      try{if(addedDay(`${day}T00:00:00+08:00`)!==day)continue;}catch{continue;}
      this.days.add(day);const file=path.join(this.directory,name),info=await lstat(file);if(!info.isFile()||info.size>MAX_FILE_BYTES)continue;
      try{const snapshot=JSON.parse(await readFile(file,'utf8'));if(snapshot.schemaVersion!==1||snapshot.source!=='zhiyu'||snapshot.timeZone!=='Asia/Shanghai'||snapshot.date!==day||!Array.isArray(snapshot.resources))continue;
        for(const record of snapshot.resources)if(typeof record.id==='string'&&timestamp(record.updatedAt))this.previous.set(`${day}/${record.id}`,record);
        this.canonical.set(day,JSON.stringify(snapshot.resources));
        if(timestamp(snapshot.exportedAt)&&(!this.status.lastExportedAt||snapshot.exportedAt>this.status.lastExportedAt))this.status.lastExportedAt=snapshot.exportedAt;
      }catch{}
    }
    this.initialized=true;
  }
  async brief(resource,secrets){
    const key=JSON.stringify([resource.title,resource.summary,resource.summaryMethod,pendingStates.has(resource.status),secrets]);
    const cached=this.summaryCache.get(resource.id);if(cached?.key===key)return cached.value;
    let text='';if(resource.summaryMethod==='extractive'&&resource.hasText&&!pendingStates.has(resource.status)){
      try{text=(await readFile(path.join(this.resourceDir,resource.id,'extracted.txt'),'utf8')).slice(0,50000);}catch{}
    }
    const value=twoSentenceSummary(resource,{text,secrets});this.summaryCache.set(resource.id,{key,value});return value;
  }
  async publish(catalog,{secrets=[]}={}){
    await this.init();const exportedAt=timestamp(this.now());if(!exportedAt)throw new Error('同步时间无效。');
    const groups=new Map([...this.days].sort().map(day=>[day,[]])),ids=new Set();
    for(const r of catalog.resources){
      if(typeof r.id!=='string'||!/^[-\w]{1,160}$/.test(r.id)||ids.has(r.id))throw new Error('资源 ID 无效或重复，未覆盖同步文件。');ids.add(r.id);
      const day=addedDay(r.createdAt),record={id:r.id,title:compact(r.title,500,secrets)||'未命名资源',addedAt:timestamp(r.createdAt),sourceType:compact(r.sourceType,32,secrets)||'file',sourceUrl:publicUrl(r.sourceUrl,secrets),categories:categories(r,catalog.domains||[],secrets),...await this.brief(r,secrets),status:compact(r.status,64,secrets)||'unknown',read:r.read===true};
      const previous=this.previous.get(`${day}/${r.id}`);
      record.updatedAt=previous&&JSON.stringify(withoutUpdate(previous))===JSON.stringify(record)?timestamp(previous.updatedAt):exportedAt;
      if(!groups.has(day))groups.set(day,[]);groups.get(day).push(record);
    }
    const plans=[];
    for(const [day,resources] of groups){
      resources.sort((a,b)=>a.addedAt.localeCompare(b.addedAt)||a.id.localeCompare(b.id));
      if(resources.length>MAX_RESOURCES)throw new Error(`${day} 的资源超过 10000 项，未覆盖同步文件。`);
      const body=JSON.stringify({schemaVersion:1,source:'zhiyu',date:day,timeZone:'Asia/Shanghai',exportedAt,resources},null,2);
      if(Buffer.byteLength(body)>MAX_FILE_BYTES)throw new Error(`${day} 的同步文件超过 10 MiB，未覆盖同步文件。`);
      plans.push({day,resources,body,canonical:JSON.stringify(resources)});
    }
    let changed=0;
    for(const plan of plans){
      const file=path.join(this.directory,`${plan.day}.json`);let validFile=false;
      if(this.canonical.get(plan.day)===plan.canonical){try{validFile=(await lstat(file)).isFile();}catch{}}
      if(!validFile){
        const temporary=path.join(this.directory,`.${plan.day}.${randomUUID()}.tmp`);
        try{await writeFile(temporary,plan.body,{mode:0o600,flag:'wx'});await rename(temporary,file);}finally{await unlink(temporary).catch(()=>{});}
        this.canonical.set(plan.day,plan.canonical);this.status.lastExportedAt=exportedAt;changed++;
      }
      this.days.add(plan.day);
    }
    this.previous=new Map(plans.flatMap(plan=>plan.resources.map(r=>[`${plan.day}/${r.id}`,r])));
    for(const id of this.summaryCache.keys())if(!ids.has(id))this.summaryCache.delete(id);
    this.status={...this.status,status:'ready',dateCount:plans.length,resourceCount:catalog.resources.length,error:null};
    return {changed,...this.status};
  }
  failed(error){this.status={...this.status,status:'error',error:error.message};}
}
