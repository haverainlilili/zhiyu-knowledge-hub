import { classify } from '../public/taxonomy.js';
import { randomUUID } from 'node:crypto';

// These are matching rules, not initial library content. Categories are only
// materialized after a resource supplies matching text.
const rule=(domainKey,domainName,topicKey,topicName,signals,terms)=>({domainKey,domainName,topicKey,topicName,signals,terms:terms.map(([name,...aliases])=>({name,aliases:[name,...aliases]}))});
const rules=[
  rule('retrieval','检索与 RAG','hybrid','混合检索',['混合检索','hybrid search','rrf','rerank'],[['向量检索','vector search'],['关键词检索','bm25','稀疏检索'],['RRF 融合','rrf'],['重排序','rerank'],['上下文构建','拼上下文','上下文']]),
  rule('retrieval','检索与 RAG','rag','检索增强生成',['rag','检索增强生成','retrieval augmented generation'],[['文档处理','切片','分块','chunk'],['向量化','embedding'],['知识检索','召回','retrieval'],['上下文','context'],['生成回答','生成','llm']]),
  rule('retrieval','检索与 RAG','vector','向量检索',['向量检索','vector search','向量数据库'],[['向量表示','embedding','向量化'],['相似度','cosine','余弦'],['索引','index','hnsw'],['召回','topk'],['重排序','rerank']]),
  rule('agent','Agent','memory','记忆系统',['长期记忆','工作记忆','记忆系统','agent memory','episodic memory'],[['工作记忆','短期记忆','上下文'],['长期记忆','long-term memory'],['情景记忆','episodic'],['语义记忆','semantic memory'],['记忆检索','检索','retrieval']]),
  rule('agent','Agent','tools','工具编排',['工具编排','工具调用','function calling','mcp','tool orchestration'],[['任务规划','planning'],['工具接口','mcp','工具注册'],['调用执行','工具调用','execution'],['状态管理','checkpoint','langgraph'],['反馈恢复','重试','feedback']]),
  rule('agent','Agent','multiagent','多智能体协作',['多智能体','multi-agent','multiagent'],[['角色分工','角色','分工'],['消息通信','通信','消息'],['任务路由','路由','委派'],['共享状态','共享'],['结果汇合','汇合']]),
  rule('architecture','模型架构','transformer','Transformer',['transformer','注意力机制','self-attention'],[['输入表示','embedding','token'],['注意力机制','attention'],['位置编码','rope','位置编码'],['前馈网络','ffn','mlp'],['输出生成','decoding','解码']]),
  rule('architecture','模型架构','moe','混合专家 MoE',['moe','混合专家','mixture of experts'],[['路由器','router'],['专家网络','专家','expert'],['稀疏激活','稀疏'],['负载均衡','负载','load balancing'],['并行通信','all-to-all','通信']]),
  rule('architecture','模型架构','multimodal','多模态',['多模态','multimodal','视觉语言模型'],[['模态编码','encoder','编码器'],['表示对齐','对齐','alignment'],['融合机制','fusion','融合'],['跨模态推理','推理'],['模态生成','生成','audio']]),
  rule('training','模型训练','finetuning','微调与对齐',['微调','sft','lora','rlhf','dpo','ppo'],[['训练数据','数据'],['监督微调','sft'],['参数适配','lora'],['偏好优化','dpo','rlhf','ppo'],['训练评估','评估','验证']]),
  rule('training','模型训练','pretraining','预训练',['预训练','pretraining','分布式训练','训练目标'],[['数据处理','清洗','去重','分词'],['训练目标','loss'],['优化策略','optimizer','学习率'],['分布式训练','fsdp','并行'],['检查点','checkpoint']]),
  rule('evaluation','测评','benchmarks','基准与指标',['测评','评测','benchmark','evaluation','基准测试'],[['任务与数据','数据集','dataset'],['评分指标','指标','metric'],['自动评测','llm-as-judge','自动评测'],['人工评测','人工','human evaluation'],['结果分析','误差','分析']]),
  rule('engineering','软件工程','systems','系统设计',['系统设计','系统架构','数据库','缓存','分布式系统'],[['模块接口','接口','api'],['数据存储','数据库','storage'],['缓存','cache'],['通信','网络','通信'],['运行维护','监控','部署']]),
  rule('engineering','软件工程','development','软件开发',['编程','软件开发','typescript','javascript','react','python'],[['程序结构','函数','模块'],['依赖与接口','依赖','api'],['测试','测试','test'],['构建部署','部署','build'],['错误处理','异常','错误']])
];

export const categoryName=value=>String(value||'').trim().replace(/\s+/g,' ').slice(0,40);
export const nameKey=value=>String(value||'').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
const escapeRegex=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function containsTerm(text,term){
  const source=String(text).toLowerCase(),needle=String(term).toLowerCase();
  return /^[a-z0-9-]+$/i.test(needle)?new RegExp(`(?<![a-z0-9])${escapeRegex(needle)}(?![a-z0-9])`,'i').test(source):source.includes(needle);
}
function excerpt(text,aliases){
  const lines=String(text).split(/\n+/).map(s=>s.trim()).filter(Boolean);
  return (lines.find(s=>aliases.some(k=>containsTerm(s,k)))||'').slice(0,180);
}
export function suggestLocal(title,text,domains){
  if(!String(text).trim())return null;
  // The opening text and title outweigh code examples and incidental mentions.
  const opening=text.slice(0,6000);
  const ranked=rules.map(r=>({...r,score:r.signals.reduce((n,s)=>n+(containsTerm(title,s)?18:0)+(containsTerm(opening,s)?6:0),0)})).filter(r=>r.score>=6).sort((a,b)=>b.score-a.score);
  if(ranked.length){
    const r=ranked[0],matched=r.signals.filter(s=>containsTerm(`${title}\n${opening}`,s));
    return {...r,confidence:r.score>=21?'high':'medium',reason:`正文和标题包含：${matched.slice(0,4).join('、')}。`,terms:r.terms.filter(t=>t.aliases.some(k=>containsTerm(text,k))).map(t=>({...t,detail:excerpt(text,t.aliases)}))};
  }
  const existing=classify(title,text,domains);
  if(existing.length)return {classifications:existing.slice(0,1),confidence:'medium',reason:'正文关键词与已有知识节点匹配。'};
  const topicName=categoryName(title.replace(/\.(md|txt|html|pdf|docx)$/i,''))||'未命名资料';
  return {domainKey:'other',domainName:'其他资料',topicKey:null,topicName,terms:[],confidence:'low',reason:'没有找到明确的主题匹配，暂按资源标题归类，建议调整。'};
}

export function validateAISuggestion(value,text){
  if(!value||typeof value!=='object')return null;
  const domainName=categoryName(value.domainName),topicName=categoryName(value.topicName),evidence=String(value.evidence||'').trim().slice(0,200);
  if(!domainName||!topicName||evidence.length<8||!nameKey(text).includes(nameKey(evidence)))return null;
  const nodeNames=Array.isArray(value.nodeNames)?value.nodeNames:[];
  const terms=nodeNames.filter(n=>typeof n==='string'&&n.length<=40&&containsTerm(text,n)).slice(0,8).map(name=>({name,aliases:[name],detail:excerpt(text,[name])}));
  return {domainName,topicName,terms,confidence:'medium',reason:`AI 根据正文建议：${evidence}`,domainKey:null,topicKey:null};
}

export function materializeSuggestion(domains,draft,id){
  if(draft.classifications)return draft.classifications;
  const topicKey=draft.topicKey?`${draft.domainKey}/${draft.topicKey}`:null;
  const routed=topicKey?domains.flatMap(domain=>domain.topics.map(topic=>({domain,topic}))).find(v=>(v.topic.autoKeys||[]).includes(topicKey)):null;
  let d=routed?.domain||domains.find(d=>(draft.domainKey&&(d.autoKeys||[]).includes(draft.domainKey))||nameKey(d.name)===nameKey(draft.domainName));
  if(!d){d={id:id(),name:draft.domainName,subtitle:'根据资源自动归类',icon:'boxes',color:'#7c6bc4',autoKeys:draft.domainKey?[draft.domainKey]:[],origin:'auto',topics:[]};domains.push(d);}
  if(draft.domainKey)d.autoKeys=[...new Set([...(d.autoKeys||[]),draft.domainKey])];
  let t=routed?.topic||d.topics.find(t=>(topicKey&&(t.autoKeys||[]).includes(topicKey))||nameKey(t.name)===nameKey(draft.topicName));
  if(!t){const topicId=id();t={id:topicId,name:draft.topicName,description:'节点来自资源正文中的主题。连线表示包含相关主题，可以调整节点和关系。',autoKeys:topicKey?[topicKey]:[],origin:'auto',nodes:[{id:`${topicId}-root`,label:draft.topicName,detail:'此主题下的资源。',keywords:[draft.topicName],x:360,y:80}],edges:[]};d.topics.push(t);}
  if(topicKey)t.autoKeys=[...new Set([...(t.autoKeys||[]),topicKey])];
  if(t.origin==='auto'&&!t.structureEdited){
    for(const term of draft.terms||[]){
      if(t.nodes.length>=12)break;
      if(t.nodes.some(n=>nameKey(n.label)===nameKey(term.name)))continue;
      const i=t.nodes.length-1,node={id:id(),label:term.name,detail:term.detail,keywords:term.aliases,x:155+(i%3)*205,y:230+Math.floor(i/3)*155};
      t.nodes.push(node);t.edges.push({from:t.nodes[0].id,to:node.id,label:'涉及'});
    }
  }
  const matching=t.nodes.filter(n=>(n.keywords||[n.label]).some(k=>containsTerm(draft.sourceText||'',k))).map(n=>n.id);
  return [{domainId:d.id,topicId:t.id,nodeIds:[...new Set([t.nodes[0]?.id,...matching].filter(Boolean))]}];
}

export function mergedTopic(target,source){
  const nodes=structuredClone(target.nodes),mapping=new Map();
  for(const n of source.nodes){let match=nodes.find(v=>nameKey(v.label)===nameKey(n.label));if(!match){match=structuredClone(n);if(nodes.some(v=>v.id===match.id))match.id=randomUUID();nodes.push(match);}else match.keywords=[...new Set([...(match.keywords||[]),...(n.keywords||[])])].slice(0,20);mapping.set(n.id,match.id);}
  const edges=structuredClone(target.edges);
  for(const e of source.edges){const from=mapping.get(e.from),to=mapping.get(e.to);if(from!==to&&!edges.some(v=>v.from===from&&v.to===to&&v.label===e.label))edges.push({...e,from,to});}
  if(nodes.length>60||edges.length>120)throw new Error('合并后图谱超出节点或关系上限，请先精简结构。');
  return {nodes:nodes.map((n,i)=>({...n,x:155+(i%3)*205,y:80+Math.floor(i/3)*175})),edges,mapping};
}
