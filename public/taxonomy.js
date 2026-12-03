export function classify(title,text,sourceDomains=[]) {
  const source=`${title}\n${text.slice(0,45000)}`.toLowerCase();
  const candidates=[];
  for(const d of sourceDomains) for(const t of d.topics) {
    const scores=t.nodes.map(n=>({node:n.id,score:n.keywords.reduce((s,k)=>s+(source.includes(k.toLowerCase())?(k.length>4?3:1):0),0)}));
    const total=scores.reduce((s,n)=>s+n.score,0);
    if(total)candidates.push({domainId:d.id,topicId:t.id,nodeIds:scores.filter(n=>n.score>0).map(n=>n.node),score:total});
  }
  return candidates.sort((a,b)=>b.score-a.score).slice(0,3).map(({score,...rest})=>rest);
}
