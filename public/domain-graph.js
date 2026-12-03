export const domainRootId=domainId=>`domain-${domainId}`;

export function buildDomainGraph(domain,resources=[]){
  if(!domain)return null;
  const topics=domain.topics||[],topicIds=new Set(topics.map(t=>t.id)),counts=new Map(topics.map(t=>[t.id,new Set()])),domainResources=new Set(),pairs=new Map();
  for(const resource of resources){
    const ids=[...new Set((resource.classifications||[]).filter(c=>c.domainId===domain.id&&topicIds.has(c.topicId)).map(c=>c.topicId))];
    if(ids.length)domainResources.add(resource.id);
    for(const id of ids)counts.get(id).add(resource.id);
    for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++){
      const [from,to]=[ids[i],ids[j]].sort(),key=JSON.stringify([from,to]);
      if(!pairs.has(key))pairs.set(key,{from,to,resources:new Set()});pairs.get(key).resources.add(resource.id);
    }
  }
  const rootId=domainRootId(domain.id),position=(id,x,y)=>{
    const saved=domain.overviewPositions?.[id];return {x:Number.isFinite(saved?.x)?saved.x:x,y:Number.isFinite(saved?.y)?saved.y:y};
  };
  const nodes=[{id:rootId,label:domain.name,detail:`${topics.length} 个细分领域 · ${domainResources.size} 个资源`,resourceCount:domainResources.size,...position(rootId,360,80)},...topics.map((topic,i)=>({id:topic.id,topicId:topic.id,label:topic.name,detail:`${topic.nodes?.length||0} 个知识节点 · ${counts.get(topic.id).size} 个资源`,resourceCount:counts.get(topic.id).size,...position(topic.id,155+(i%3)*205,230+Math.floor(i/3)*155)}))];
  const edges=[...topics.map(t=>({from:rootId,to:t.id,label:'包含'})),...[...pairs.values()].map(pair=>({from:pair.from,to:pair.to,label:`共享 ${pair.resources.size} 个资源`}))];
  return {id:domain.id,level:'domain',name:domain.name,description:`包含 ${topics.length} 个细分领域。连线表示所属关系或共享资源，点击细分领域节点进入详细结构。`,nodes,edges};
}
