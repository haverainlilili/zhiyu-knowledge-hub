import {buildDomainGraph} from './domain-graph.js';
import {initChat} from './chat.js';
import {workspaceDefaults,stageLayout} from './workspace-layout.js';
import {initResourceNoteTooltip} from './resource-note.js';
import {initResourceMenu} from './resource-menu.js';
import {renderSummarySource} from './summary-source.js';
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const drawings={
  plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',folder:'<path d="M3 6h6l2 3h10v10H3z"/><path d="M3 9V5h7l2 3"/>',
  settings:'<path d="m10 3-.7 2.4-2.2 1.3-2.5-.6L2.8 9l1.8 1.9v2.4L2.8 15l1.8 3 2.5-.6 2.2 1.3L10 21h4l.7-2.3 2.2-1.3 2.5.6 1.8-3-1.8-1.7v-2.4L21.2 9l-1.8-2.9-2.5.6-2.2-1.3L14 3z"/><circle cx="12" cy="12" r="3"/>',
  orbit:'<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="5" transform="rotate(-40 12 12)"/><path d="M7 3c6 1 13 11 10 18"/>',
  layers:'<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',chart:'<path d="M4 3v18h17M8 16v-4M13 16V7M18 16v-7"/>',
  spark:'<path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>',boxes:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',file:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6"/>',link:'<path d="m10 14 4-4M8 16l-2 2a4.2 4.2 0 0 1-6-6l4-4a4.2 4.2 0 0 1 6 0M16 8l2-2a4.2 4.2 0 0 1 6 6l-4 4a4.2 4.2 0 0 1-6 0" transform="translate(1 -1) scale(.9)"/>',
  check:'<path d="m5 12 4 4L19 6"/>',circle:'<circle cx="12" cy="12" r="8"/>',upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6"/>',
  expand:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',edit:'<path d="m15 4 5 5M4 20l4-1L21 6a2.8 2.8 0 0 0-4-4L4 15z"/>',download:'<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  external:'<path d="M14 3h7v7m0-7L10 14M10 4H4v16h16v-6"/>',pointer:'<path d="m4 3 6 18 3-7 7-3z"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',trash:'<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>',refresh:'<path d="M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6M4 13a8 8 0 0 0 14 5l3-3m0 6v-6h-6"/>'
};
function icon(name){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawings[name]||drawings.file}</svg>`;}
let state={resources:[],domains:[],settings:{}};
let chatUI;
let activeDomain=null,activeTopic=null,selectedNode=null,search='',readers=[],overviewGraph=null;
let view={x:0,y:0,scale:1},graphInitialized=false,drag=null,toastTimer,refreshBusy=false;
let lastState='',modalContext=null;
let layoutPrefs=workspaceDefaults(),layoutLoaded=false,splitDrag=null;
let graphSaveQueue=Promise.resolve(),graphPending=0,graphSaveError=false,suppressNodeClickUntil=0,lastNodeTap=null;
let localPrefs={};try{localPrefs=JSON.parse(localStorage.getItem('zhiyu-view')||'{}');}catch{}
if(localPrefs.domain)activeDomain=localPrefs.domain;if(localPrefs.topic)activeTopic=localPrefs.topic;
function currentDomain(){return state.domains.find(d=>d.id===activeDomain)||state.domains[0];}
function currentTopic(){return currentDomain()?.topics.find(t=>t.id===activeTopic);}
function currentGraph(){if(activeTopic)return currentTopic();const domain=currentDomain();if(!domain)return null;if(overviewGraph?.id!==domain.id)overviewGraph=buildDomainGraph(domain,state.resources);return overviewGraph;}
function topicById(id){for(const d of state.domains){const t=d.topics.find(t=>t.id===id);if(t)return {...t,domain:d};}}
function resource(id){return state.resources.find(r=>r.id===id);}
const noteTooltip=initResourceNoteTooltip(resource);
const resourceMenu=initResourceMenu({getResource:resource,onOpen:openReader,onDelete:deleteResource,icon});
function resourceTopic(r){return topicById(r.classifications?.[0]?.topicId);}
function nodeResources(nodeId){
  if(!activeTopic){const node=currentGraph()?.nodes.find(n=>n.id===nodeId);return node?state.resources.filter(r=>r.classifications?.some(c=>c.domainId===activeDomain&&(!node.topicId||c.topicId===node.topicId))):[];}
  return state.resources.filter(r=>r.classifications?.some(c=>c.topicId===activeTopic&&c.nodeIds.includes(nodeId)));
}
const sizeLabel=bytes=>bytes>1024*1024?`${(bytes/1024/1024).toFixed(1)} MB`:bytes>1024?`${Math.round(bytes/1024)} KB`:`${bytes||0} B`;
function typeLabel(r){if(r.sourceType==='link'&&r.mime.includes('html'))return '网页';return (r.filename?.split('.').at(-1)||'链接').toUpperCase().slice(0,7);}
function timeLabel(time){const d=new Date(time),today=new Date();return d.toDateString()===today.toDateString()?'今天':`${d.getMonth()+1}/${d.getDate()}`;}
function statusLabel(r){return {queued:'等待处理',downloading:'正在下载',processing:'生成提要',error:'处理失败',blocked:'需要验证','needs-content':'待补充提要'}[r.status]||'';}
function toast(text,error=false){clearTimeout(toastTimer);$('#toast').textContent=text;$('#toast').className=`toast${error?' error':''}`;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,4200);}
async function api(url,options={}){const response=await fetch(url,{...options,headers:{'x-zhiyu-request':'1',...(options.body&&typeof options.body==='string'?{'Content-Type':'application/json'}:{}),...options.headers}});const data=await response.json();if(!response.ok)throw new Error(data.error||'操作失败，请重试。');return data;}
async function refresh(force=false){
  if(refreshBusy||drag||graphPending||splitDrag)return;refreshBusy=true;
  try{
    const next=await api('/api/state');const hash=JSON.stringify(next);
    if(drag||graphPending||splitDrag)return;
    if(force||hash!==lastState){lastState=hash;state=next;overviewGraph=null;
      if(!layoutLoaded){layoutPrefs={...layoutPrefs,...state.workspace};layoutLoaded=true;applyWorkspaceLayout();}
      if(!state.domains.some(d=>d.id===activeDomain)){activeDomain=state.domains[0]?.id||null;activeTopic=null;graphInitialized=false;selectedNode=null;}
      if(activeTopic&&!currentDomain()?.topics.some(t=>t.id===activeTopic)){activeTopic=null;graphInitialized=false;selectedNode=null;}
      renderLibrary();renderColumns();renderGraph();updateReaders();chatUI?.refresh();
    }
  }catch(error){if(force)toast(error.message,true);}finally{refreshBusy=false;}
}
function renderLibrary(){
  resourceMenu.hide();$('#show-trash').title=`回收站 · ${state.trashCount||0} 个资源`;
  const list=state.resources.filter(r=>`${r.title} ${r.summary} ${r.oneLineSummary||''} ${r.filename||''}`.toLowerCase().includes(search.toLowerCase()));
  $('#resource-total').textContent=state.resources.length;
  $('#resource-groups').innerHTML=[false,true].map(read=>{
    const items=list.filter(r=>r.read===read);
    return `<section class="resource-group ${read?'is-read':''}"><div class="group-heading">${icon(read?'check':'circle')}<span>${read?'已读':'未读'}</span><span class="group-count">${items.length}</span><span class="line"></span></div>${items.length?items.map(r=>resourceRow(r)).join(''):`<p class="empty-small">${search?'没有匹配的资源':read?'看过的资源会收在这里':'还没有未读资源，添加一个吧'}</p>`}</section>`;
  }).join('');
  const busy=state.resources.filter(r=>['queued','processing','downloading'].includes(r.status)).length;
  $('#library-status').innerHTML=busy?`<span class="pulse">${busy} 个资源处理中</span>`:`${icon('check')} 已保存到本机`;
}
function resourceRow(r){
  const topic=resourceTopic(r);const busy=['queued','processing','downloading'].includes(r.status);
  return `<button class="resource-row ${readers.some(v=>v.id===r.id)?'active':''}" data-open="${r.id}" title="${esc(r.title)}" aria-haspopup="menu" aria-expanded="false"><span class="file-icon ${busy?'pulse':''}">${icon(r.sourceType==='link'?'link':'file')}</span><span class="resource-row-content"><h3>${esc(r.title)}</h3><span class="resource-summary">${esc(r.error||r.summary||r.summaryNotice||statusLabel(r))}</span><span class="resource-meta">${topic?`<span class="resource-tag">${esc(topic.name)}</span>`:`<span class="resource-tag">${busy?'处理中':'待归类'}</span>`}${topic&&!r.classificationReviewed?'<span class="resource-tag pending">待确认</span>':''}<span>${typeLabel(r)} · ${timeLabel(r.createdAt)}</span></span></span>${!r.read?'<span class="unread-indicator"></span>':''}</button>`;
}
function renderColumns(){
  $('#domains').innerHTML=state.domains.map(d=>`<button class="domain-button ${d.id===activeDomain?'active':''}" data-domain="${d.id}" style="--domain-color:${esc(d.color)}" aria-pressed="${d.id===activeDomain}"><span class="domain-icon">${icon(d.icon)}</span><span><strong>${esc(d.name)}</strong><small>${state.resources.filter(r=>r.classifications?.some(c=>c.domainId===d.id)).length} 个资源</small></span></button>`).join('');
  $('#topics').innerHTML=(currentDomain()?.topics||[]).map((t,i)=>`<button class="topic-button ${t.id===activeTopic?'active':''}" data-topic="${t.id}" aria-pressed="${t.id===activeTopic}"><span class="topic-number">${String(i+1).padStart(2,'0')}</span><span>${esc(t.name)}</span><span class="chevron">${icon('chevron')}</span></button>`).join('');
  $('#topic-footer').textContent=currentDomain()?.subtitle||'尚未创建领域';
  $('#add-topic').disabled=!currentDomain();
  $('#manage-categories').disabled=!state.domains.length;
}
function selectDomain(id){if(!state.domains.some(d=>d.id===id))return;activeDomain=id;activeTopic=null;overviewGraph=null;selectedNode=null;lastNodeTap=null;graphInitialized=false;storeView();renderColumns();renderGraph();$('#knowledge-stage').scrollTo({left:0,behavior:'smooth'});}
function selectTopic(id){if(!currentDomain()?.topics.some(t=>t.id===id))return;activeTopic=id;selectedNode=null;lastNodeTap=null;graphInitialized=false;storeView();renderColumns();renderGraph();$('#knowledge-stage').scrollTo({left:0,behavior:'smooth'});}
function storeView(){localStorage.setItem('zhiyu-view',JSON.stringify({domain:activeDomain,topic:activeTopic}));}
function splitterBounds(){const width=$('#knowledge-stage').clientWidth;return {min:240,max:Math.min(1600,Math.max(240,width-328))};}
const paneNames={domain:'知识领域',topic:'细分领域',graph:'结构图',chat:'AI 对话'};
function syncReaderFold(v){
  const collapsed=layoutPrefs.collapsedReaders.includes(v.id);
  if(collapsed&&!v.el.classList.contains('is-collapsed')){
    const body=v.el.querySelector('.reader-body'),rect=body?.getBoundingClientRect();
    if(rect?.width&&rect.height){v.el.style.setProperty('--saved-reading-width',`${rect.width}px`);v.el.style.setProperty('--saved-reading-height',`${rect.height}px`);}
  }
  v.el.classList.toggle('is-collapsed',collapsed);
  const body=v.el.querySelector('.reader-body');if(body){body.inert=collapsed;body.setAttribute('aria-hidden',String(collapsed));}
  for(const button of v.el.querySelectorAll('[data-toggle-reader]')){button.innerHTML=icon('chevron');button.setAttribute('aria-expanded',String(!collapsed));button.title=button.ariaLabel=`${collapsed?'展开':'收起'}原文：${v.data.title}`;}
}
function toggleReaderFold(id,collapsed){
  const reader=readers.find(v=>v.id===id);if(!reader)return;
  const next=collapsed??!layoutPrefs.collapsedReaders.includes(id);
  layoutPrefs.collapsedReaders=next?[...new Set([...layoutPrefs.collapsedReaders,id])]:layoutPrefs.collapsedReaders.filter(v=>v!==id);
  applyWorkspaceLayout();saveLayout({collapsedReaders:layoutPrefs.collapsedReaders});
  requestAnimationFrame(()=>{const buttons=[...reader.el.querySelectorAll('[data-toggle-reader]')];buttons.find(b=>b.offsetParent)?.focus();});
}
function togglePane(name){
  const key=`${name}Collapsed`;layoutPrefs[key]=!layoutPrefs[key];applyWorkspaceLayout();saveLayout({[key]:layoutPrefs[key]});
  if(name==='graph'&&!layoutPrefs.graphCollapsed&&!graphInitialized)renderGraph();
  requestAnimationFrame(()=>[...$(`#${name}-panel`).querySelectorAll('[data-toggle-pane]')].find(b=>b.offsetParent)?.focus());
}
function applyWorkspaceLayout(){
  noteTooltip.hide();
  $('#resource-panel').classList.toggle('is-collapsed',layoutPrefs.libraryCollapsed);
  const toggle=$('#toggle-library');toggle.innerHTML=icon('chevron');
  toggle.title=toggle.ariaLabel=layoutPrefs.libraryCollapsed?'展开资源栏':'收起资源栏';toggle.setAttribute('aria-expanded',String(!layoutPrefs.libraryCollapsed));
  for(const [name,label] of Object.entries(paneNames)){
    const collapsed=layoutPrefs[`${name}Collapsed`],panel=$(`#${name}-panel`);panel.classList.toggle('is-collapsed',collapsed);
    for(const button of panel.querySelectorAll(`[data-toggle-pane="${name}"]`)){button.innerHTML=icon('chevron');button.title=button.ariaLabel=`${collapsed?'展开':'收起'}${label}`;button.setAttribute('aria-expanded',String(!collapsed));}
  }
  for(const reader of readers)syncReaderFold(reader);
  const collapsedReaderCount=readers.filter(r=>layoutPrefs.collapsedReaders.includes(r.id)).length;
  const stage=$('#knowledge-stage'),layout=stageLayout({...layoutPrefs,readerCount:readers.length,collapsedReaderCount},stage.clientWidth);
  stage.classList.toggle('has-readers',layout.hasReaders);stage.classList.toggle('only-rails',layout.onlyRails);
  stage.style.gridTemplateColumns=layout.columns;stage.style.minWidth=`${layout.minWidth}px`;stage.style.width=layout.onlyRails?`${layout.minWidth}px`:'';
  $('#readers').classList.toggle('single-reader',readers.length===1);$('#readers').classList.toggle('one-expanded',readers.length-collapsedReaderCount===1);$('#reading-divider').hidden=!layout.divider;
  $('#toggle-chat').setAttribute('aria-expanded',String(!layoutPrefs.chatCollapsed));$('#toggle-chat').classList.toggle('active',!layoutPrefs.chatCollapsed);
  const divider=$('#reading-divider');divider.setAttribute('aria-valuemin',240);divider.setAttribute('aria-valuemax',layout.max);divider.setAttribute('aria-valuenow',Math.round(layout.width));
}
async function saveLayout(changes){try{state.workspace=await api('/api/workspace',{method:'PATCH',body:JSON.stringify(changes)});}catch(error){toast(`布局保存失败：${error.message}`,true);}}
function setGraphWidth(width){const {min,max}=splitterBounds();layoutPrefs.graphWidth=width===null?null:Math.min(max,Math.max(min,width));applyWorkspaceLayout();}
function updateGraphSaveStatus(){const el=$('#graph-save-status');el.textContent=graphPending?'正在保存…':graphSaveError?'保存失败':'修改自动保存';el.classList.toggle('error',graphSaveError);}
function saveNodeChanges(topicId,nodeId,changes){
  return queueGraphSave('/api/graph/node',{topicId,nodeId,...changes});
}
function queueGraphSave(route,changes){
  graphPending++;graphSaveError=false;updateGraphSaveStatus();
  const job=graphSaveQueue.catch(()=>{}).then(()=>api(route,{method:'PATCH',body:JSON.stringify(changes)}));graphSaveQueue=job;
  return job.catch(error=>{graphSaveError=true;throw error;}).finally(()=>{graphPending--;updateGraphSaveStatus();if(!graphPending&&!drag)refresh(true);});
}

function renderGraph(){
  noteTooltip.hide();
  const topic=currentGraph(),overview=topic?.level==='domain';
  $('#edit-graph').disabled=!topic;$('#edit-graph').innerHTML=`${icon('edit')} ${overview?'调整分类':'编辑结构'}`;
  $('#graph-canvas').setAttribute('aria-label',overview?'知识领域关系图，点击细分领域进入，拖动节点调整位置，拖动空白平移，滚轮缩放':'知识关系图，拖动节点调整位置，双击修改文字，拖动空白平移，滚轮缩放');
  $('#graph-empty').hidden=Boolean(topic);
  $('.graph-hint').hidden=!topic;
  $('.graph-controls').hidden=!topic;
  if(!topic){
    $('#breadcrumbs').textContent='知识结构';
    $('#graph-title').textContent='还没有知识结构';
    $('#graph-description').textContent='添加知识领域和细分领域，再整理节点与资源之间的关系。';
    $('#graph-stats').textContent='0 个节点 · 0 条关系';
    $('#graph').innerHTML='';$('#node-card').hidden=true;
    selectedNode=null;graphInitialized=false;return;
  }
  $('#breadcrumbs').innerHTML=overview?`${esc(currentDomain().name)} ${icon('chevron')} 领域概览`:`<button class="breadcrumb-button" data-domain="${activeDomain}" title="查看领域关系图">${esc(currentDomain().name)}</button> ${icon('chevron')} ${esc(topic.name)}`;
  $('#graph-title').textContent=topic.name;$('#graph-description').textContent=topic.description;
  $('#graph-stats').textContent=`${overview?`${currentDomain().topics.length} 个细分领域`:`${topic.nodes.length} 个节点`} · ${topic.edges.length} 条关系`;
  $('#graph-legend').textContent=overview?'知识领域 / 细分领域':'知识节点';
  $('.graph-hint').innerHTML=`${icon('pointer')} ${overview?'点击细分领域进入 · 拖动节点':'拖动节点 · 双击改文字'}`;
  const byId=new Map(topic.nodes.map(n=>[n.id,n]));
  const edges=topic.edges.map(e=>{
    const a=byId.get(e.from),b=byId.get(e.to);if(!a||!b)return '';
    if(overview&&e.from!==topic.nodes[0].id){
      const bottom=Math.max(a.y,b.y)+95;
      return `<g><path class="graph-edge" d="M${a.x},${a.y+37} C${a.x},${bottom} ${b.x},${bottom} ${b.x},${b.y+37}"/><text class="graph-edge-text" x="${(a.x+b.x)/2}" y="${bottom-18}" text-anchor="middle">${esc(e.label)}</text></g>`;
    }
    const dx=b.x-a.x,dy=b.y-a.y;const ratio=Math.min(87/Math.max(Math.abs(dx),.1),37/Math.max(Math.abs(dy),.1));
    const ax=a.x+dx*ratio,ay=a.y+dy*ratio,bx=b.x-dx*ratio,by=b.y-dy*ratio;
    const midY=(ay+by)/2;const midX=(ax+bx)/2;
    return `<g><path class="graph-edge" d="M${ax},${ay} C${ax},${midY} ${bx},${midY} ${bx},${by}" marker-end="url(#arrow)"/><text class="graph-edge-text" x="${midX+5}" y="${midY-7}" text-anchor="middle">${esc(e.label)}</text></g>`;
  }).join('');
  const nodes=topic.nodes.map((n,i)=>{
    const count=nodeResources(n.id).length;
    const action=overview?(n.topicId?'点击进入细分领域，可拖动':'点击查看领域资源，可拖动'):'可拖动，双击编辑';
    return `<g class="graph-node ${i===0?'root':''} ${selectedNode===n.id?'selected':''}" data-node="${n.id}" transform="translate(${n.x-87},${n.y-37})" tabindex="0" role="button" aria-label="${esc(n.label)}，${count} 个相关资源，${action}"><title>${esc(n.label)} · ${action}</title><rect class="node-bg" width="174" height="74" rx="9"/><circle class="node-point" cx="19" cy="23" r="3"/><text class="node-label" x="31" y="28">${esc(n.label.slice(0,10))}</text><text class="node-subtitle" x="19" y="53">${i===0?(overview?'DOMAIN OVERVIEW':'KNOWLEDGE MAP'):`${String(i).padStart(2,'0')} / ${n.detail.slice(0,12)}${n.detail.length>12?'…':''}`}</text><text class="node-resource-count" x="155" y="28" text-anchor="end">${count||'·'}</text></g>`;
  }).join('');
  $('#graph').innerHTML=`<defs><filter id="shadow" x="-20%" y="-20%" width="150%" height="150%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#6d4c8e" flood-opacity=".04"/></filter><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6" fill="none" stroke="#c8b9d6" stroke-width="1.2"/></marker></defs><g id="graph-content">${edges}${nodes}</g>`;
  if(!graphInitialized&&!layoutPrefs.graphCollapsed){fitGraph();graphInitialized=true;}else applyView();
  renderNodeCard();
}
function applyView(){const content=$('#graph-content');if(content)content.setAttribute('transform',`translate(${view.x},${view.y}) scale(${view.scale})`);$('#zoom-value').textContent=`${Math.round(view.scale*100)}%`;}
function fitGraph(){
  if(layoutPrefs.graphCollapsed)return;
  const nodes=currentGraph()?.nodes;if(!nodes?.length)return;const canvas=$('#graph-canvas');
  const minX=Math.min(...nodes.map(n=>n.x))-110,maxX=Math.max(...nodes.map(n=>n.x))+110,minY=Math.min(...nodes.map(n=>n.y))-70,maxY=Math.max(...nodes.map(n=>n.y))+70;
  const width=canvas.clientWidth,height=canvas.clientHeight;
  previousCanvasSize={width,height};
  view.scale=Math.min((width-75)/(maxX-minX),(height-95)/(maxY-minY),1.2);view.scale=Math.max(.3,view.scale);
  view.x=width/2-(minX+maxX)/2*view.scale;view.y=height/2-(minY+maxY)/2*view.scale;applyView();
}
function zoom(factor,px,py){const c=$('#graph-canvas');const x=px??c.clientWidth/2,y=py??c.clientHeight/2;const next=Math.min(2.5,Math.max(.3,view.scale*factor));view.x=x-(x-view.x)*next/view.scale;view.y=y-(y-view.y)*next/view.scale;view.scale=next;applyView();}
function chooseNode(id){const node=currentGraph()?.nodes.find(n=>n.id===id);if(!activeTopic&&node?.topicId)return selectTopic(node.topicId);selectedNode=selectedNode===id?null:id;for(const el of $('#graph').querySelectorAll('[data-node]'))el.classList.toggle('selected',el.dataset.node===selectedNode);renderNodeCard();}
function renderNodeCard(){
  noteTooltip.hide();
  const card=$('#node-card'),node=currentGraph()?.nodes.find(n=>n.id===selectedNode);
  card.hidden=!node;if(!node)return;const resources=nodeResources(node.id),nearBottom=view.y+node.y*view.scale>$('#graph-canvas').clientHeight/2;
  card.style.top=nearBottom?'14px':'auto';card.style.bottom=nearBottom?'auto':'20px';
  card.innerHTML=`<div class="node-card-header"><h3>${esc(node.label)}</h3><div class="node-card-tools">${activeTopic?`<button class="icon-button" data-edit-node="${node.id}" aria-label="编辑节点文字" title="编辑节点文字">${icon('edit')}</button>`:''}<button class="icon-button" data-close-node aria-label="关闭节点资源">${icon('close')}</button></div></div><p>${esc(node.detail)}</p><div class="node-list-label">相关资源 / ${resources.length}</div>${resources.length?'<div class="node-note-hint">移到资源上查看一句话总结</div>':''}${resources.length?resources.map(r=>`<button class="node-resource" data-open="${r.id}">${icon(r.sourceType==='link'?'link':'file')}<span>${esc(r.title)}</span>${icon('chevron')}</button>`).join(''):'<div class="node-card-empty">还没有资源关联到这个节点</div>'}${activeTopic?`<button class="text-button" data-attach-node>${icon('plus')} 关联已有资源</button>`:''}`;
}
function showNodeEditor(id){
  const topic=currentTopic(),node=topic?.nodes.find(n=>n.id===id);if(!node)return;
  modalContext={type:'node',topicId:topic.id,nodeId:id};
  modal('编辑节点文字','修改名称和说明，保留当前节点位置与资源关联。',`<form id="node-form"><label class="form-label" for="node-label">节点名称</label><input id="node-label" class="form-input" value="${esc(node.label)}" maxlength="60" required><label class="form-label" for="node-detail">节点说明</label><textarea id="node-detail" class="form-input" rows="4" maxlength="1000">${esc(node.detail)}</textarea><button class="primary-button" type="submit">保存节点文字</button></form>`);
  $('#node-label').focus();$('#node-label').select();
}

async function openReader(id){
  const exists=readers.find(v=>v.id===id);if(exists){if(layoutPrefs.collapsedReaders.includes(id))toggleReaderFold(id,false);exists.el.scrollIntoView({behavior:'smooth',block:'nearest',inline:'end'});return;}
  try{
    const data=await api(`/api/resources/${id}`);if(!resource(id))return;const view=hasFormattedPage(data)?'formatted':data.mime==='application/pdf'?'original':'text';const reader={id,data,view,wide:view!=='text',version:JSON.stringify(resource(id))};readers.push(reader);
    const el=document.createElement('article');el.className='reader foldable';el.id=`reader-${id}`;el.dataset.reader=id;reader.el=el;$('#readers').append(el);applyWorkspaceLayout();renderReader(reader);renderLibrary();
    requestAnimationFrame(()=>{if(readers.length===1)fitGraph();el.scrollIntoView({behavior:'smooth',block:'nearest',inline:'end'});});
  }catch(error){toast(error.message,true);}
}
function renderReader(v){
  const r=v.data;
  v.el.classList.toggle('wide',Boolean(v.wide));
  v.el.innerHTML=`<div class="pane-rail"><button class="icon-button pane-toggle" data-toggle-reader="${r.id}" aria-controls="reader-${r.id}"></button><span>原文阅读</span><span class="rail-resource-title" title="${esc(r.title)}">${esc(r.title)}</span><button class="icon-button" data-close-reader="${r.id}" aria-label="关闭原文：${esc(r.title)}" title="关闭原文">${icon('close')}</button></div><header class="reader-header"><div class="reader-topline"><button class="text-button" data-back-graph>← 返回图谱</button><span class="eyebrow">${String(readers.indexOf(v)+1).padStart(2,'0')} / 阅读</span><div class="reader-tools"><button class="icon-button pane-toggle" data-toggle-reader="${r.id}" aria-controls="reader-${r.id}"></button><button class="icon-button" data-chat-resource="${r.id}" aria-label="用这份资料向 AI 提问" title="用这份资料向 AI 提问">${icon('spark')}</button><button class="icon-button" data-reader-width="${r.id}" title="${v.wide?'收窄阅读':'展开阅读'}" aria-label="${v.wide?'收窄阅读':'展开阅读'}">${icon('expand')}</button><button class="icon-button" data-classify="${r.id}" title="编辑提要与归类" aria-label="编辑提要与归类">${icon('edit')}</button><button class="icon-button" data-download="${r.id}" title="导出原文件" aria-label="导出原文件">${icon('download')}</button><button class="icon-button" data-close-reader="${r.id}" title="关闭阅读面板" aria-label="关闭阅读面板">${icon('close')}</button></div></div><h2>${esc(r.title)}</h2><div class="reader-meta"><span>${typeLabel(r)}</span><span>·</span><span>${sizeLabel(r.size)}</span>${r.pages?`<span>· ${r.pages} 页</span>`:''}<span>·</span><span>${new Date(r.createdAt).toLocaleDateString('zh-CN')}</span>${r.sourceType==='demo'?'<span class="resource-tag demo">内置示例</span>':''}</div><div class="reader-tabs">${hasFormattedPage(r)?`<button class="reader-tab ${v.view==='formatted'?'active':''}" data-reader-view="formatted" data-id="${r.id}">${/\.docx$/i.test(r.filename)?'排版阅读':'原文排版'}</button>`:r.mime==='application/pdf'?`<button class="reader-tab ${v.view==='original'?'active':''}" data-reader-view="original" data-id="${r.id}">原文排版</button>`:''}<button class="reader-tab ${v.view==='text'?'active':''}" data-reader-view="text" data-id="${r.id}">提要与纯文本</button>${!hasFormattedPage(r)&&r.mime!=='application/pdf'?`<button class="reader-tab ${v.view==='original'?'active':''}" data-reader-view="original" data-id="${r.id}">原文件</button>`:''}<button class="read-toggle ${r.read?'done':''}" data-read-toggle="${r.id}">${icon(r.read?'check':'circle')} ${r.read?'已读':'标记已读'}</button></div></header><div class="reader-body ${v.view==='formatted'?'is-page':v.view==='original'?'is-original':''}">${readerBody(v)}</div><footer class="reader-footer"><span>${r.sourceType==='link'?'网页快照 · 本地保存':'原文件 · 本地保存'}</span>${r.sourceUrl?`<a href="${esc(r.sourceUrl)}" target="_blank" rel="noopener noreferrer">查看来源 ↗</a>`:''}<button data-reveal="${r.id}">在目录中显示</button></footer>`;
  syncReaderFold(v);
  const note=document.createElement('section');note.className='personal-summary';v.el.querySelector('.reader-header').append(note);renderPersonalSummary(v);
}
function renderPersonalSummary(v){
  const r=v.data,note=r.oneLineSummary||'';
  v.el.querySelector('.personal-summary').innerHTML=`<div class="personal-summary-heading"><span>我的一句话总结</span><button class="text-button" data-edit-one-line="${r.id}" aria-label="${note?'编辑':'填写'}一句话总结">${icon('edit')} ${note?'编辑':'填写'}</button></div><p class="${note?'':'is-empty'}">${esc(note||'用自己的话，记下这份资料最值得记住的一点。')}</p>`;
}
function showPersonalSummary(id){
  const r=resource(id);if(!r)return;modalContext={type:'one-line-summary',id};
  modal('我的一句话总结','写下你对这份资料的理解，鼠标移到结构图的资源上时会显示。',`<form id="one-line-summary-form"><label class="form-label" for="one-line-summary">一句话总结</label><textarea id="one-line-summary" class="form-input" rows="3" maxlength="200" placeholder="用一句话写下你的理解…">${esc(r.oneLineSummary||'')}</textarea><p class="form-help">最多 200 字。由你填写，AI 不会覆盖；清空后保存可移除。</p><button class="primary-button" type="submit">保存一句话总结</button></form>`);
  $('#one-line-summary').focus();
}
function hasFormattedPage(r){return r.mime?.includes('html')||/\.(html?|docx)$/i.test(r.filename||'');}
function readerBody(v){
  const r=v.data;
  if(r.status==='blocked')return `<div class="warning-card"><strong>尚未获取公众号正文</strong><p style="margin-top:10px">${esc(r.error)}</p>${r.accessMessage?`<p class="form-help" style="margin-top:12px">微信提示：${esc(r.accessMessage)}</p>`:''}<div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:18px"><button class="quiet-button" data-browser-article="${r.id}">${icon('external')} 打开原文并导入</button><button class="quiet-button" data-paste-resource="${r.id}">${icon('edit')} 粘贴正文</button></div><p class="form-help" style="margin-top:15px">如果文章只能在微信里打开，可以复制正文后粘贴，或保存成 PDF 后导入知屿。</p><button class="text-button" data-retry="${r.id}" style="margin-top:12px">重新下载</button></div>`;
  if(r.status==='error')return `<div class="warning-card">${esc(r.error)}<button class="quiet-button" data-retry="${r.id}" style="margin-top:15px">${icon('refresh')} 重试处理</button></div>`;
  if(['queued','processing','downloading'].includes(r.status))return `<div class="unsupported pulse">${icon('clock')}${statusLabel(r)}…<br>完成后会自动显示提要和正文。</div>`;
  if(v.view==='formatted')return `<div class="original-toolbar"><span>${/\.docx$/i.test(r.filename)?'Word 排版阅读':'本地原文排版'}</span><button class="text-button" data-reload-page="${r.id}">重新加载排版</button></div><iframe class="reader-page" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" src="/api/resources/${r.id}/page?v=${v.pageVersion||0}" title="${esc(r.title)} · 原文排版"></iframe>`;
  if(v.view==='original'){
    if(r.mime==='application/pdf')return `<iframe class="reader-pdf" src="/api/resources/${r.id}/file" title="${esc(r.title)}"></iframe>`;
    if(/^image\/(png|jpeg|gif|webp|avif)$/.test(r.mime))return `<div style="padding:20px"><img class="reader-image" src="/api/resources/${r.id}/file" alt="${esc(r.title)}"></div>`;
    if(r.mime.startsWith('audio/'))return `<div style="padding:28px"><audio class="reader-media" controls src="/api/resources/${r.id}/file"></audio></div>`;
    if(r.mime.startsWith('video/'))return `<video class="reader-media" controls src="/api/resources/${r.id}/file"></video>`;
    return `<div class="unsupported">${icon('file')}原文件已保存在本地资源目录。<br>此格式可导出后用对应软件查看。<button class="quiet-button" data-download="${r.id}">${icon('download')} 导出原文件</button><button class="text-button" data-reveal="${r.id}">在目录中显示</button></div>`;
  }
  const method={extractive:'本地提要',ai:'AI 总结',manual:'手动提要',metadata:'文件说明'}[r.summaryMethod]||'资源提要';
  const aiNote=r.aiError?.includes('Unexpected token')?'AI 接口未返回有效 JSON，已保留本地提要和归类。':r.aiError;
  return `${classificationPanel(r)}<section class="summary-box"><div class="summary-label"><span>${icon('spark')}${method}</span><button class="text-button" data-regenerate-summary="${r.id}" title="重新生成中文摘要，保留原文和归类">重新生成</button></div><p>${esc(r.summary||r.summaryNotice||'暂无中文提要。')}</p>${aiNote?`<div class="summary-note">${esc(aiNote)}</div>`:''}${r.extractionLimited?'<div class="summary-note">当前正文仅提取前 300 页，原文件完整保存。</div>':''}${renderSummarySource(r)}</section>${r.hasText?`<div class="reader-content">${renderText(r.text||'')}</div>`:`<div class="unsupported">${icon('file')}可以查看原文件，或补充提要与知识归类。<button class="quiet-button" data-classify="${r.id}">${icon('edit')} 补充资源信息</button></div>`}`;
}
function classificationPanel(r){
  const labels=(r.classifications||[]).map(c=>{const t=topicById(c.topicId);return t?`${t.domain.name} / ${t.name}`:null;}).filter(Boolean);
  const label=r.classificationReviewed?'已确认归类':r.classificationMethod==='ai'?'AI 归类 · 待确认':'自动归类 · 待确认';
  return `<section class="classification-box"><div class="classification-label">${labels.length?label:'待归类'}${r.classificationConfidence==='low'?'<span class="resource-tag pending">建议调整</span>':''}</div><p>${labels.length?labels.map(esc).join('<br>'):'提取正文后可以自动归类。'}</p>${r.classificationReason?`<details><summary>归类依据</summary><p>${esc(r.classificationReason)}</p></details>`:''}<div class="classification-actions">${labels.length&&!r.classificationReviewed?`<button class="quiet-button" data-confirm-classification="${r.id}">${icon('check')} 确认归类</button>`:''}<button class="text-button" data-classify="${r.id}">调整归类</button>${r.hasText?`<button class="text-button" data-reclassify="${r.id}" title="替换当前归类，使用本地规则重新建议">重新自动归类</button>`:''}</div></section>`;
}
function renderText(text){
  const lines=text.split('\n');let output='',paragraph=[],code=[],inCode=false;
  const flush=()=>{if(paragraph.length){output+=`<p>${paragraph.map(esc).join('\n')}</p>`;paragraph=[];}};
  for(const line of lines){
    if(/^```/.test(line)){flush();if(inCode){output+=`<pre>${esc(code.join('\n'))}</pre>`;code=[];}inCode=!inCode;continue;}
    if(inCode){code.push(line);continue;}
    if(!line.trim()){flush();continue;}
    const heading=line.match(/^(#{1,3})\s+(.+)$/);if(heading){flush();output+=`<h${heading[1].length}>${esc(heading[2])}</h${heading[1].length}>`;continue;}
    const bullet=line.match(/^[-*]\s+(.+)$/);if(bullet){flush();output+=`<ul><li>${esc(bullet[1])}</li></ul>`;continue;}
    paragraph.push(line);
  }flush();if(code.length)output+=`<pre>${esc(code.join('\n'))}</pre>`;return output;
}
async function updateReaders(){
  layoutPrefs.collapsedReaders=layoutPrefs.collapsedReaders.filter(id=>resource(id));
  for(const reader of [...readers])if(!resource(reader.id))closeReader(reader.id);
  for(const reader of readers){
    const r=resource(reader.id);if(!r)continue;const next=JSON.stringify({resource:r,labels:r.classifications?.map(c=>{const t=topicById(c.topicId);return t?`${t.domain.name}/${t.name}`:'';})});if(next===reader.version)continue;
    reader.version=next;
    if(['queued','processing','downloading'].includes(r.status)){reader.data={...reader.data,...r};renderReader(reader);}
    else if(reader.view!=='text'&&reader.data.status===r.status&&reader.data.filename===r.filename){reader.data={...reader.data,...r};renderPersonalSummary(reader);reader.el.querySelector('.reader-header h2').textContent=r.title;const button=reader.el.querySelector('[data-read-toggle]');button.className=`read-toggle ${r.read?'done':''}`;button.innerHTML=`${icon(r.read?'check':'circle')} ${r.read?'已读':'标记已读'}`;}
    else if(reader.data.status!==r.status||reader.data.summary!==r.summary){try{reader.data=await api(`/api/resources/${r.id}`);renderReader(reader);}catch{}}
    else {const top=reader.el.querySelector('.reader-body')?.scrollTop||0;reader.data={...reader.data,...r};renderReader(reader);reader.el.querySelector('.reader-body').scrollTop=top;}
  }
}
function closeReader(id){const v=readers.find(r=>r.id===id);v?.el.remove();readers=readers.filter(r=>r.id!==id);applyWorkspaceLayout();renderLibrary();}
async function toggleRead(id){try{await api(`/api/resources/${id}`,{method:'PATCH',body:JSON.stringify({read:!resource(id).read})});await refresh(true);}catch(error){toast(error.message,true);}}
async function retry(id){try{await api(`/api/resources/${id}/retry`,{method:'POST'});toast('开始重新处理资源');await refresh(true);}catch(error){toast(error.message,true);}}
async function regenerateSummary(id,button){
  button.disabled=true;button.textContent='正在生成…';
  try{const result=await api(`/api/resources/${id}/summary`,{method:'POST'});toast(result.summary?'中文摘要已更新':result.summaryNotice,Boolean(result.aiError));await refresh(true);}
  catch(error){toast(error.message,true);}finally{button.disabled=false;button.textContent='重新生成';}
}
async function confirmClassification(id){try{await api(`/api/resources/${id}`,{method:'PATCH',body:JSON.stringify({classificationReviewed:true})});toast('归类已确认，自动处理会保留你的选择');await refresh(true);}catch(error){toast(error.message,true);}}
async function reclassify(id){try{await api(`/api/resources/${id}/classify`,{method:'POST'});toast('已重新自动归类，可以确认或调整');await refresh(true);}catch(error){toast(error.message,true);}}
async function reloadPage(id,button){if(button)button.disabled=true;try{await api(`/api/resources/${id}/page-refresh`,{method:'POST'});const v=readers.find(v=>v.id===id);if(v){v.pageVersion=Date.now();renderReader(v);}toast('原文排版已重新加载');}catch(error){toast(error.message,true);}finally{if(button)button.disabled=false;}}
async function classifyAll(){const button=$('#classify-all');button.disabled=true;try{const result=await api('/api/auto-classify',{method:'POST'});toast(`已自动归类 ${result.classified} 个资源；已确认的归类会保留`);await refresh(true);}catch(error){toast(error.message,true);}finally{button.disabled=false;}}
function download(id){const link=document.createElement('a');link.href=`/api/resources/${id}/download`;link.download=resource(id).filename;document.body.append(link);link.click();link.remove();}
async function reveal(id){try{await api('/api/reveal',{method:'POST',body:JSON.stringify({id})});}catch(error){toast(error.message,true);}}
async function deleteResource(id){
  if(!resource(id))return;
  try{await api(`/api/resources/${id}`,{method:'DELETE'});state.resources=state.resources.filter(r=>r.id!==id);state.trashCount=(state.trashCount||0)+1;overviewGraph=null;updateReaders();renderLibrary();renderColumns();renderGraph();chatUI?.refresh();toast('资源已移到回收站，可在资源栏底部恢复');await refresh(true);}
  catch(error){toast(error.message,true);}
}
async function showTrash(){
  try{const data=await api('/api/trash');modalContext={type:'trash'};
    modal('回收站','删除的资源可以恢复，原文、摘要和你的一句话总结会保留。',`<div class="trash-list">${data.resources.length?data.resources.map(r=>`<div class="trash-row"><div><strong>${esc(r.title)}</strong><small>删除于 ${new Date(r.deletedAt).toLocaleString('zh-CN')}</small></div><button class="quiet-button" data-restore-resource="${r.id}">恢复资源</button></div>`).join(''):'<p class="empty-small">回收站为空</p>'}</div>`);
  }catch(error){toast(error.message,true);}
}
async function restoreResource(id,button){
  button.disabled=true;
  try{const result=await api(`/api/resources/${id}/restore`,{method:'POST'});toast(result.classificationChanged?'资源已恢复，请检查归类':'资源已恢复');await refresh(true);await showTrash();}
  catch(error){formError(error);}finally{button.disabled=false;}
}

function modal(title,description,body,wide=false){
  resourceMenu.hide();
  noteTooltip.hide();
  const dialog=$('#modal');dialog.className=wide?'graph-editor':'';
  $('#modal-content').innerHTML=`<header class="modal-head"><div><h2>${esc(title)}</h2><p>${esc(description)}</p></div><button class="icon-button" data-close-modal aria-label="关闭">${icon('close')}</button></header><div class="modal-body">${body}<div class="form-error" id="form-error" hidden></div></div>`;
  if(!dialog.open)dialog.showModal();
}
function formError(error){const el=$('#form-error');if(el){el.textContent=error.message||error;el.hidden=false;}}
function closeModal(){$('#modal').close();modalContext=null;}
function showImport(mode='link',resourceId=null){
  modalContext={type:'import',mode,resourceId};const existing=resourceId?resource(resourceId):null;
  const tabs=existing?'':`<div class="modal-tabs"><button class="${mode==='link'?'active':''}" data-import-tab="link">${icon('link')} 添加链接</button><button class="${mode==='file'?'active':''}" data-import-tab="file">${icon('file')} 导入文件</button><button class="${mode==='text'?'active':''}" data-import-tab="text">${icon('edit')} 粘贴正文</button></div>`;
  let body;
  if(mode==='link')body=`<form id="import-link-form"><label class="form-label" for="link-input">资源链接</label><input class="form-input" type="url" id="link-input" placeholder="https://…" required autofocus><p class="form-help">网页保存原始快照并提取正文，直链文件保存原文件。公众号被微信拦截时，可打开原文完成验证后导入，或粘贴正文。</p><button type="submit" class="primary-button">${icon('plus')} 保存到资源库</button></form>`;
  else if(mode==='text')body=`<form id="import-text-form"><label class="form-label" for="text-title">文章标题</label><input class="form-input" id="text-title" placeholder="填入文章标题" value="${existing&&existing.title!=='mp.weixin.qq.com'?esc(existing.title):''}" required><label class="form-label" for="text-source">原文链接（可选）</label><input class="form-input" id="text-source" type="url" placeholder="https://mp.weixin.qq.com/s/…" value="${esc(existing?.sourceUrl||'')}"><label class="form-label" for="text-content">文章正文</label><textarea class="form-input" id="text-content" rows="9" placeholder="在微信或浏览器中复制正文，粘贴到这里…" required></textarea><p class="form-help">正文会保存为本地文件，自动生成提要和知识归类。${existing?'会补充到当前资源，保留原链接与阅读状态。':''}</p><button class="primary-button" type="submit">${icon('check')} 保存正文并生成提要</button></form>`;
  else body=`<label class="upload-area" for="file-input">${icon('upload')}<strong>选择文件，或拖到窗口中</strong><span>支持多选 · 单文件最大 100 MB</span><span>PDF / DOCX / Markdown / TXT / 网页</span><input id="file-input" type="file" multiple hidden></label><p class="form-help">图片、音视频等文件也会原样保存，当前需要手动补充提要；扫描 PDF 需要先进行 OCR。</p><div id="file-progress" class="file-progress"></div>`;
  modal(existing?'补充文章正文':'添加资源',existing?'在微信中复制文章内容，粘贴后即可在知屿中阅读。':'链接和文件都会保存到你的本地资源目录。',tabs+body);
  if(mode==='link')setTimeout(()=>$('#link-input')?.focus(),50);
}
async function openArticleResource(id){try{await api(`/api/resources/${id}/browser`,{method:'POST'});toast('原文窗口已打开，正文显示后点击“导入当前正文”');}catch(error){toast(error.message,true);}}
async function uploadFiles(files){
  const list=[...files];if(!list.length)return;let success=0;
  for(let i=0;i<list.length;i++){
    const file=list[i];const progress=$('#file-progress');if(progress)progress.textContent=`正在保存 ${i+1}/${list.length}：${file.name}`;
    try{if(file.size>100*1024*1024)throw new Error(`${file.name} 超过 100 MB。`);await api('/api/import-file',{method:'POST',headers:{'x-file-name':encodeURIComponent(file.name),'x-file-type':file.type||''},body:await file.arrayBuffer()});success++;}
    catch(error){toast(error.message,true);}
  }
  if(success){toast(`已保存 ${success} 个文件，正在生成提要`);if(modalContext?.type==='import')closeModal();await refresh(true);}
}
function showSettings(){
  modalContext={type:'settings'};const s=state.settings,sync=state.dailyNotesSync;
  const syncInfo=sync?`<div class="folder-box">${icon('folder')}<span>每日笔记同步 · ${sync.status==='ready'?`已导出 ${sync.resourceCount} 个资源`:sync.status==='error'?'导出暂未完成':'准备导出'}<small>${esc(sync.directory)}</small><small>${sync.status==='error'?esc(sync.error):'按首次添加日期保存两句话提要，阅读与分类变化会自动更新。'}</small></span></div>`:'';
  modal('工作台设置','原文件、提要和阅读状态都保存在本机。',`<div class="folder-box">${icon('folder')}<span>${esc(s.resourceDir)}<small>软件维护的资源目录 · 每个资源独立保存</small></span></div>${syncInfo}<form id="settings-form"><div class="setting-row"><div><strong>使用 AI 总结与归类</strong><p>开启后，模型会根据正文生成提要和建议分类。<br>接口失败时保留本地提要和归类。</p></div><input id="ai-enabled" class="switch" type="checkbox" ${s.aiEnabled?'checked':''} aria-label="使用 AI 总结与归类"></div><label class="form-label" for="ai-endpoint">兼容 OpenAI 的接口地址</label><input class="form-input" id="ai-endpoint" type="url" value="${esc(s.endpoint)}" placeholder="https://api.example.com/v1" required><label class="form-label" for="ai-model">模型名称</label><input class="form-input" id="ai-model" value="${esc(s.model)}" placeholder="填入服务商提供的模型名称"><label class="form-label" for="ai-key">API Key</label><input class="form-input" id="ai-key" type="password" autocomplete="off" placeholder="${s.hasApiKey?'已保存，留空保持现有密钥':'本地服务无需密钥时可留空'}"><label class="form-help"><input type="checkbox" id="clear-key"> 清除已保存的密钥</label><p class="form-help">AI 对话也使用此接口和模型，不需要开启自动总结。摘要统一使用中文；未启用自动总结时，本机只提取中文关键句，外文资料需启用 AI。密钥保存在本机配置文件中，请勿分享该文件。已有资源可在阅读面板中点击“重新生成”。</p><button class="primary-button" type="submit">保存设置</button></form>`);
}
function showClassification(id){
  const r=resource(id);modalContext={type:'classify',id,classifications:structuredClone(r.classifications||[])};
  modal('编辑资源信息','选择知识领域和节点，让资源出现在对应的关系图中。',`<form id="classify-form"><label class="form-label" for="resource-title">资源名称</label><input id="resource-title" class="form-input" value="${esc(r.title)}" required><label class="form-label" for="resource-summary">简短提要</label><textarea id="resource-summary" class="form-input" rows="4">${esc(r.summary)}</textarea><div id="classification-list"></div><label class="form-label" for="classification-topic">添加知识归类</label><div style="display:flex;gap:8px;align-items:flex-start"><select class="form-input" id="classification-topic">${state.domains.map(d=>`<optgroup label="${esc(d.name)}">${d.topics.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select><button type="button" class="quiet-button" data-add-classification>${icon('plus')}</button></div><button type="submit" class="primary-button">保存提要与归类</button></form>`);renderClassifications();
}
function renderClassifications(){
  const values=modalContext.classifications;
  $('#classification-list').innerHTML=values.map((c,i)=>{
    const t=topicById(c.topicId);if(!t)return '';
    return `<div class="classification-row"><div class="classification-top">${esc(t.domain.name)} / ${esc(t.name)}<button type="button" data-remove-classification="${i}" aria-label="移除归类">${icon('close')}</button></div><div class="checkbox-grid">${t.nodes.map(n=>`<label class="node-checkbox"><input type="checkbox" data-node-check="${i}" value="${n.id}" ${c.nodeIds.includes(n.id)?'checked':''}>${esc(n.label)}</label>`).join('')}</div></div>`;
  }).join('');
}
function showAttach(){
  const node=currentTopic()?.nodes.find(n=>n.id===selectedNode);if(!node)return;
  modalContext={type:'attach',topicId:activeTopic,nodeId:node.id,domainId:activeDomain};
  modal(`关联资源 · ${node.label}`,'勾选后，资源会关联到当前知识节点。',`<form id="attach-form"><div style="max-height:350px;overflow:auto">${state.resources.map(r=>`<label class="node-checkbox" style="margin-bottom:8px"><input type="checkbox" value="${r.id}" name="attach-resource" ${nodeResources(node.id).some(v=>v.id===r.id)?'checked':''}><span>${esc(r.title)}</span></label>`).join('')}</div><button type="submit" class="primary-button">保存资源关联</button></form>`);
}
function showGraphEditor(){
  const t=currentTopic();if(!t)return currentDomain()?showCategoryManager():undefined;modalContext={type:'graph',topicId:t.id,nodes:structuredClone(t.nodes),edges:structuredClone(t.edges)};
  modal(`编辑结构 · ${t.name}`,'调整知识节点、说明和关系。保存后，资源关联到未被删除的节点。',`<form id="graph-form"><label class="form-label" for="graph-desc">领域说明</label><textarea class="form-input" id="graph-desc" rows="2">${esc(t.description)}</textarea><div class="editor-tabs"><span>知识节点 / 名称与说明</span><button type="button" class="text-button" data-add-graph-node>+ 添加节点</button></div><div id="editor-nodes" class="editor-nodes"></div><div class="form-divider"></div><div class="editor-tabs"><span>结构关系 / 起点 → 终点</span><button type="button" class="text-button" data-add-graph-edge>+ 添加关系</button></div><div id="editor-edges" class="editor-edges"></div><p class="form-help">节点位置沿用你拖动后的布局。归类关键词使用节点名称，可以在资源中手动补充关联。</p><button type="submit" class="primary-button">保存知识结构</button></form>`,true);renderGraphEditor();
}
function renderGraphEditor(){
  const {nodes,edges}=modalContext;
  $('#editor-nodes').innerHTML=nodes.map((n,i)=>`<div class="editor-node-row"><input class="form-input" data-graph-node-name="${i}" value="${esc(n.label)}" placeholder="节点名称" required><input class="form-input" data-graph-node-detail="${i}" value="${esc(n.detail)}" placeholder="节点说明"><button type="button" data-delete-graph-node="${i}" aria-label="删除节点">${icon('trash')}</button></div>`).join('');
  $('#editor-edges').innerHTML=edges.map((e,i)=>`<div class="editor-edge-row"><select class="form-input" data-graph-edge-from="${i}" aria-label="关系起点">${nodes.map(n=>`<option value="${n.id}" ${n.id===e.from?'selected':''}>${esc(n.label)}</option>`).join('')}</select><select class="form-input" data-graph-edge-to="${i}" aria-label="关系终点">${nodes.map(n=>`<option value="${n.id}" ${n.id===e.to?'selected':''}>${esc(n.label)}</option>`).join('')}</select><input class="form-input" data-graph-edge-label="${i}" value="${esc(e.label)}" placeholder="关系名称"><button type="button" data-delete-graph-edge="${i}" aria-label="删除关系">${icon('trash')}</button></div>`).join('');
}
function showAddDomain(){modalContext={type:'domain'};modal('添加知识领域','创建你自己的知识分类。',`<form id="domain-form"><label class="form-label" for="domain-name">知识领域名称</label><input class="form-input" id="domain-name" placeholder="如：系统设计" required><label class="form-label" for="first-topic">第一个细分领域</label><input class="form-input" id="first-topic" placeholder="如：缓存架构" required><button class="primary-button" type="submit">创建领域</button></form>`);}
function showAddTopic(){if(!currentDomain())return showAddDomain();modalContext={type:'topic',domainId:activeDomain};modal('添加细分领域',`添加到 ${currentDomain().name}。`, `<form id="topic-form"><label class="form-label" for="new-topic-name">细分领域名称</label><input class="form-input" id="new-topic-name" placeholder="如：任务规划" required><button class="primary-button" type="submit">创建细分领域</button></form>`);}
function categoryChoices(kind){return kind==='domain'?state.domains.map(d=>({id:d.id,name:d.name,label:d.name})):state.domains.flatMap(d=>d.topics.map(t=>({id:t.id,name:t.name,label:`${d.name} / ${t.name}`})));}
function categoryManagerFields(){
  const choices=categoryChoices($('#category-kind').value),select=$('#category-source');
  select.innerHTML=choices.map(v=>`<option value="${v.id}">${esc(v.label)}</option>`).join('');
  updateCategorySource();
}
function updateCategorySource(){
  const choices=categoryChoices($('#category-kind').value),source=choices.find(v=>v.id===$('#category-source').value);
  $('#category-name').value=source?.name||'';
  $('#category-target').innerHTML='<option value="">选择要合并到的分类</option>'+choices.filter(v=>v.id!==source?.id).map(v=>`<option value="${v.id}">${esc(v.label)}</option>`).join('');
  $('#category-rename').disabled=!source;$('#category-merge').disabled=!source||choices.length<2;
}
function showCategoryManager(){
  modalContext={type:'categories'};
  modal('调整分类','修改名称，或把相近分类合并。合并会保留资源并更新归类和节点关联。',`<form id="category-form"><label class="form-label" for="category-kind">分类层级</label><select class="form-input" id="category-kind"><option value="domain">知识领域</option><option value="topic">细分领域</option></select><label class="form-label" for="category-source">选择分类</label><select class="form-input" id="category-source"></select><label class="form-label" for="category-name">名称</label><input class="form-input" id="category-name" maxlength="40"><button id="category-rename" class="quiet-button" type="submit" data-category-action="rename">保存名称</button><div class="form-divider"></div><label class="form-label" for="category-target">合并到</label><select class="form-input" id="category-target"></select><p class="form-help">归类会转到目标分类。细分领域的节点和关系也会一起合并。</p><button id="category-merge" class="primary-button" type="submit" data-category-action="merge">合并分类</button></form>`);
  categoryManagerFields();
}

document.addEventListener('click',async(event)=>{
  const el=event.target.closest('button,a');if(!el)return;
  if(el.dataset.togglePane&&el.dataset.togglePane!=='chat')return togglePane(el.dataset.togglePane);
  if(el.dataset.toggleReader)return toggleReaderFold(el.dataset.toggleReader);
  if(el.hasAttribute('data-create-domain'))return showAddDomain();
  if(el.dataset.open)return openReader(el.dataset.open);
  if(el.dataset.browserArticle)return openArticleResource(el.dataset.browserArticle);
  if(el.dataset.pasteResource)return showImport('text',el.dataset.pasteResource);
  if(el.hasAttribute('data-back-graph')){$('#knowledge-stage').scrollTo({left:0,behavior:'smooth'});return;}
  if(el.dataset.domain)return selectDomain(el.dataset.domain);
  if(el.dataset.topic)return selectTopic(el.dataset.topic);
  if(el.hasAttribute('data-close-node')){selectedNode=null;renderGraph();return;}
  if(el.hasAttribute('data-attach-node'))return showAttach();
  if(el.dataset.editNode)return showNodeEditor(el.dataset.editNode);
  if(el.dataset.closeReader)return closeReader(el.dataset.closeReader);
  if(el.dataset.restoreResource)return restoreResource(el.dataset.restoreResource,el);
  if(el.dataset.readToggle)return toggleRead(el.dataset.readToggle);
  if(el.dataset.readerView){const v=readers.find(r=>r.id===el.dataset.id);v.view=el.dataset.readerView;renderReader(v);return;}
  if(el.dataset.download)return download(el.dataset.download);
  if(el.dataset.reveal)return reveal(el.dataset.reveal);
  if(el.dataset.retry)return retry(el.dataset.retry);
  if(el.dataset.regenerateSummary)return regenerateSummary(el.dataset.regenerateSummary,el);
  if(el.dataset.editOneLine)return showPersonalSummary(el.dataset.editOneLine);
  if(el.dataset.confirmClassification)return confirmClassification(el.dataset.confirmClassification);
  if(el.dataset.reclassify)return reclassify(el.dataset.reclassify);
  if(el.dataset.reloadPage)return reloadPage(el.dataset.reloadPage,el);
  if(el.dataset.readerWidth){const v=readers.find(v=>v.id===el.dataset.readerWidth);v.wide=!v.wide;v.el.classList.toggle('wide',v.wide);el.title=v.wide?'收窄阅读':'展开阅读';el.setAttribute('aria-label',el.title);if(readers.length===1){setGraphWidth(v.wide?240:$('#knowledge-stage').clientWidth*.60);saveLayout({graphWidth:layoutPrefs.graphWidth});}requestAnimationFrame(()=>v.el.scrollIntoView({behavior:'smooth',block:'nearest',inline:'end'}));return;}
  if(el.dataset.classify)return showClassification(el.dataset.classify);
  if(el.hasAttribute('data-close-modal'))return closeModal();
  if(el.dataset.importTab)return showImport(el.dataset.importTab);
  if(el.hasAttribute('data-add-classification')){const t=topicById($('#classification-topic').value);if(!t)return toast('请先添加知识领域');if(!modalContext.classifications.some(c=>c.topicId===t.id)){modalContext.classifications.push({domainId:t.domain.id,topicId:t.id,nodeIds:[]});renderClassifications();}return;}
  if(el.hasAttribute('data-remove-classification')){modalContext.classifications.splice(Number(el.dataset.removeClassification),1);renderClassifications();return;}
  if(el.hasAttribute('data-add-graph-node')){const i=modalContext.nodes.length;modalContext.nodes.push({id:crypto.randomUUID(),label:'新节点',detail:'',keywords:[],x:155+(i%3)*205,y:80+Math.floor(i/3)*175});renderGraphEditor();return;}
  if(el.hasAttribute('data-delete-graph-node')){if(modalContext.nodes.length===1)return toast('图谱至少需要一个节点');const [removed]=modalContext.nodes.splice(Number(el.dataset.deleteGraphNode),1);modalContext.edges=modalContext.edges.filter(e=>e.from!==removed.id&&e.to!==removed.id);renderGraphEditor();return;}
  if(el.hasAttribute('data-add-graph-edge')){if(modalContext.nodes.length<2)return toast('先添加两个节点');modalContext.edges.push({from:modalContext.nodes[0].id,to:modalContext.nodes[1].id,label:'关联'});renderGraphEditor();return;}
  if(el.hasAttribute('data-delete-graph-edge')){modalContext.edges.splice(Number(el.dataset.deleteGraphEdge),1);renderGraphEditor();}
});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='file-input')uploadFiles(el.files);
  if(el.id==='category-kind')categoryManagerFields();
  if(el.id==='category-source')updateCategorySource();
  if(el.hasAttribute('data-node-check')){const c=modalContext.classifications[Number(el.dataset.nodeCheck)];c.nodeIds=el.checked?[...c.nodeIds,el.value]:c.nodeIds.filter(id=>id!==el.value);}
  if(el.hasAttribute('data-graph-edge-from'))modalContext.edges[Number(el.dataset.graphEdgeFrom)].from=el.value;
  if(el.hasAttribute('data-graph-edge-to'))modalContext.edges[Number(el.dataset.graphEdgeTo)].to=el.value;
});
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.hasAttribute('data-graph-node-name'))modalContext.nodes[Number(el.dataset.graphNodeName)].label=el.value;
  if(el.hasAttribute('data-graph-node-detail'))modalContext.nodes[Number(el.dataset.graphNodeDetail)].detail=el.value;
  if(el.hasAttribute('data-graph-edge-label'))modalContext.edges[Number(el.dataset.graphEdgeLabel)].label=el.value;
});
document.addEventListener('submit',async(event)=>{
  if(event.target.id.startsWith('chat-'))return;
  event.preventDefault();const form=event.target;const button=event.submitter||form.querySelector('[type=submit]');if(button)button.disabled=true;
  try{
    if(form.id==='import-link-form'){await api('/api/import-url',{method:'POST',body:JSON.stringify({url:$('#link-input').value.trim()})});toast('链接已加入，正在下载和生成提要');}
    if(form.id==='import-text-form'){await api('/api/import-text',{method:'POST',body:JSON.stringify({resourceId:modalContext.resourceId,title:$('#text-title').value,text:$('#text-content').value,sourceUrl:$('#text-source').value.trim()})});toast('正文已保存，正在生成提要');}
    if(form.id==='settings-form'){await api('/api/settings',{method:'PUT',body:JSON.stringify({aiEnabled:$('#ai-enabled').checked,endpoint:$('#ai-endpoint').value,model:$('#ai-model').value,apiKey:$('#ai-key').value,clearApiKey:$('#clear-key').checked})});toast('设置已保存');}
    if(form.id==='classify-form'){await api(`/api/resources/${modalContext.id}`,{method:'PATCH',body:JSON.stringify({title:$('#resource-title').value,summary:$('#resource-summary').value,classifications:modalContext.classifications})});toast('资源信息已保存');}
    if(form.id==='one-line-summary-form'){await api(`/api/resources/${modalContext.id}`,{method:'PATCH',body:JSON.stringify({oneLineSummary:$('#one-line-summary').value})});toast('一句话总结已保存');}
    if(form.id==='node-form'){await saveNodeChanges(modalContext.topicId,modalContext.nodeId,{label:$('#node-label').value,detail:$('#node-detail').value});toast('节点文字已保存');}
    if(form.id==='graph-form'){
      const nodes=modalContext.nodes.map(n=>({...n,keywords:[...new Set([n.label,...n.keywords])]}));
      await api('/api/graph',{method:'PUT',body:JSON.stringify({topicId:modalContext.topicId,nodes,edges:modalContext.edges,description:$('#graph-desc').value})});graphInitialized=false;selectedNode=null;toast('知识结构已保存');
    }
    if(form.id==='domain-form'){const d=await api('/api/domains',{method:'POST',body:JSON.stringify({name:$('#domain-name').value,topicName:$('#first-topic').value})});activeDomain=d.id;activeTopic=null;graphInitialized=false;selectedNode=null;storeView();toast('领域已创建');}
    if(form.id==='topic-form'){const t=await api('/api/topics',{method:'POST',body:JSON.stringify({domainId:modalContext.domainId,name:$('#new-topic-name').value})});activeTopic=t.id;graphInitialized=false;selectedNode=null;storeView();toast('细分领域已创建');}
    if(form.id==='category-form'){
      const kind=$('#category-kind').value,id=$('#category-source').value;
      if(event.submitter?.dataset.categoryAction==='merge'){const targetId=$('#category-target').value;if(!targetId)throw new Error('请选择合并目标。');await api('/api/categories/merge',{method:'POST',body:JSON.stringify({kind,sourceId:id,targetId})});toast('分类已合并，资源关联已更新');}
      else {await api('/api/categories',{method:'PATCH',body:JSON.stringify({kind,id,name:$('#category-name').value})});toast('分类名称已更新');}
      graphInitialized=false;selectedNode=null;
    }
    if(form.id==='attach-form'){
      const {topicId,nodeId,domainId}=modalContext;const selected=new Set([...form.querySelectorAll('[name=attach-resource]:checked')].map(el=>el.value));
      for(const r of state.resources){const was=r.classifications.some(c=>c.topicId===topicId&&c.nodeIds.includes(nodeId));if(was===selected.has(r.id))continue;const classes=structuredClone(r.classifications);let c=classes.find(c=>c.topicId===topicId);if(selected.has(r.id)){if(!c){c={domainId,topicId,nodeIds:[]};classes.push(c);}c.nodeIds.push(nodeId);}else c.nodeIds=c.nodeIds.filter(id=>id!==nodeId);await api(`/api/resources/${r.id}`,{method:'PATCH',body:JSON.stringify({classifications:classes})});}toast('资源关联已保存');
    }
    closeModal();await refresh(true);
  }catch(error){formError(error);}finally{if(button)button.disabled=false;}
});

$('#add-resource').innerHTML=`${icon('plus')} 添加资源 <span style="font-size:10px;opacity:.55;margin-left:35px">⌘ I</span>`;
$('#directory').innerHTML=`${icon('folder')} 资源目录`;$('#settings').innerHTML=icon('settings');$('#search-icon').innerHTML=icon('search');
$('#add-domain').innerHTML=`${icon('plus')} 添加领域`;$('#add-topic').innerHTML=`${icon('plus')} 添加细分领域`;
$('#edit-graph').innerHTML=`${icon('edit')} 编辑结构`;$('#graph-hint-icon').innerHTML=icon('pointer');$('#drop-icon').innerHTML=icon('upload');
$('#zoom-in').innerHTML=icon('plus');$('#zoom-out').innerHTML=icon('minus');$('#fit-graph').innerHTML=icon('expand');
applyWorkspaceLayout();updateGraphSaveStatus();
$('#toggle-library').onclick=()=>{layoutPrefs.libraryCollapsed=!layoutPrefs.libraryCollapsed;applyWorkspaceLayout();saveLayout({libraryCollapsed:layoutPrefs.libraryCollapsed});};
$('#add-resource').onclick=()=>showImport();$('#settings').onclick=showSettings;$('#directory').onclick=()=>reveal();
$('#add-domain').onclick=showAddDomain;$('#add-topic').onclick=showAddTopic;$('#edit-graph').onclick=showGraphEditor;
$('#manage-categories').onclick=showCategoryManager;$('#classify-all').onclick=classifyAll;
$('#show-all').onclick=()=>{search='';$('#search').value='';renderLibrary();$('#resource-groups').scrollTop=0;};
$('#show-trash').onclick=showTrash;
$('#search').oninput=event=>{search=event.target.value;renderLibrary();};
$('#zoom-in').onclick=()=>zoom(1.15);$('#zoom-out').onclick=()=>zoom(1/1.15);$('#fit-graph').onclick=fitGraph;
$('#modal').addEventListener('click',event=>{if(event.target===$('#modal')){const rect=$('#modal').getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)closeModal();}});
$('#graph').addEventListener('click',event=>{const target=event.target.closest('[data-node]');if(target&&event.detail===0&&Date.now()>suppressNodeClickUntil)chooseNode(target.dataset.node);});
$('#graph').addEventListener('dblclick',event=>{const target=event.target.closest('[data-node]');if(target&&activeTopic&&!$('#modal').open){event.preventDefault();showNodeEditor(target.dataset.node);}});
$('#graph').addEventListener('keydown',event=>{const target=event.target.closest('[data-node]');if(!target)return;if(event.key==='F2'&&activeTopic){event.preventDefault();showNodeEditor(target.dataset.node);}else if(['Enter',' '].includes(event.key)){event.preventDefault();chooseNode(target.dataset.node);}});
$('#graph-canvas').addEventListener('wheel',event=>{if(event.target.closest('#node-card'))return;event.preventDefault();if(drag||splitDrag)return;const rect=$('#graph-canvas').getBoundingClientRect();zoom(Math.exp(-event.deltaY*.0015),event.clientX-rect.left,event.clientY-rect.top);},{passive:false});
$('#graph-canvas').addEventListener('pointerdown',event=>{
  if(event.button!==0||drag||event.target.closest('.graph-controls,#node-card'))return;
  const target=event.target.closest('[data-node]'),node=target&&currentGraph()?.nodes.find(n=>n.id===target.dataset.node);
  drag={kind:node?'node':'pan',pointerId:event.pointerId,x:event.clientX,y:event.clientY,vx:view.x,vy:view.y,scale:view.scale,moved:false,...(node?{node,topicId:activeTopic,domainId:activeTopic?null:activeDomain,nx:node.x,ny:node.y}:{})};
  $('#graph-canvas').classList.add(node?'moving-node':'panning');$('#graph-canvas').setPointerCapture(event.pointerId);
});
$('#graph-canvas').addEventListener('pointermove',event=>{
  if(!drag||drag.pointerId!==event.pointerId)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<4)return;drag.moved=true;
  if(drag.kind==='node'){drag.node.x=Math.min(1600,Math.max(0,drag.nx+dx/drag.scale));drag.node.y=Math.min(1600,Math.max(0,drag.ny+dy/drag.scale));renderGraph();}
  else {view.x=drag.vx+dx;view.y=drag.vy+dy;applyView();}
});
function finishGraphDrag(event,cancel=false){
  if(!drag||drag.pointerId!==event.pointerId)return;const finished=drag;drag=null;
  $('#graph-canvas').classList.remove('panning','moving-node');if($('#graph-canvas').hasPointerCapture(event.pointerId))$('#graph-canvas').releasePointerCapture(event.pointerId);
  if(finished.moved)suppressNodeClickUntil=Date.now()+250;
  if(finished.kind==='node'&&finished.moved){
    lastNodeTap=null;
    if(cancel){Object.assign(finished.node,{x:finished.nx,y:finished.ny});renderGraph();}
    else (finished.domainId?queueGraphSave('/api/domains/graph-node',{domainId:finished.domainId,nodeId:finished.node.id,x:finished.node.x,y:finished.node.y}):saveNodeChanges(finished.topicId,finished.node.id,{x:finished.node.x,y:finished.node.y})).catch(error=>toast(`节点位置保存失败，已恢复上次保存位置：${error.message}`,true));
  }
  else if(finished.kind==='node'&&!cancel){
    if(finished.domainId){chooseNode(finished.node.id);return;}
    const time=Date.now();if(lastNodeTap?.id===finished.node.id&&time-lastNodeTap.time<450){lastNodeTap=null;showNodeEditor(finished.node.id);}else{lastNodeTap={id:finished.node.id,time};chooseNode(finished.node.id);}
  }
}
$('#graph-canvas').addEventListener('pointerup',event=>finishGraphDrag(event));$('#graph-canvas').addEventListener('pointercancel',event=>finishGraphDrag(event,true));
$('#graph-canvas').addEventListener('lostpointercapture',event=>{if(drag?.pointerId===event.pointerId)finishGraphDrag(event,true);});
const divider=$('#reading-divider');
divider.addEventListener('pointerdown',event=>{if(event.button!==0||splitDrag)return;event.preventDefault();splitDrag={pointerId:event.pointerId,start:layoutPrefs.graphWidth};divider.setPointerCapture(event.pointerId);document.body.classList.add('resizing-panes');});
divider.addEventListener('pointermove',event=>{if(splitDrag?.pointerId!==event.pointerId)return;setGraphWidth(event.clientX-$('#knowledge-stage').getBoundingClientRect().left);});
function finishPaneDrag(event,cancel=false){if(splitDrag?.pointerId!==event.pointerId)return;const start=splitDrag.start;splitDrag=null;document.body.classList.remove('resizing-panes');if(divider.hasPointerCapture(event.pointerId))divider.releasePointerCapture(event.pointerId);if(cancel)setGraphWidth(start);else saveLayout({graphWidth:layoutPrefs.graphWidth});}
divider.addEventListener('pointerup',event=>finishPaneDrag(event));divider.addEventListener('pointercancel',event=>finishPaneDrag(event,true));divider.addEventListener('lostpointercapture',event=>{if(splitDrag?.pointerId===event.pointerId)finishPaneDrag(event,true);});
divider.addEventListener('dblclick',()=>{setGraphWidth(null);saveLayout({graphWidth:null});});
divider.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(event.key))return;event.preventDefault();const {min,max}=splitterBounds(),current=Number(divider.getAttribute('aria-valuenow'));setGraphWidth(event.key==='Enter'?null:event.key==='Home'?min:event.key==='End'?max:current+(event.key==='ArrowLeft'?-24:24));saveLayout({graphWidth:layoutPrefs.graphWidth});});
document.addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='i'){event.preventDefault();showImport();}if(event.key==='Escape'&&!$('#modal').open){selectedNode=null;renderGraph();}});
let dragDepth=0;
document.addEventListener('dragenter',event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();dragDepth++;$('#drop-overlay').hidden=false;}});
document.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();});
document.addEventListener('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('#drop-overlay').hidden=true;});
document.addEventListener('drop',event=>{event.preventDefault();dragDepth=0;$('#drop-overlay').hidden=true;if(event.dataTransfer.files.length)uploadFiles(event.dataTransfer.files);});
let previousCanvasSize={width:$('#graph-canvas').clientWidth,height:$('#graph-canvas').clientHeight};
new ResizeObserver(()=>{const canvas=$('#graph-canvas'),next={width:canvas.clientWidth,height:canvas.clientHeight};if(!next.width||!next.height)return;if(graphInitialized&&!drag){view.x+=(next.width-previousCanvasSize.width)/2;view.y+=(next.height-previousCanvasSize.height)/2;applyView();}previousCanvasSize=next;}).observe($('#graph-canvas'));
new ResizeObserver(()=>applyWorkspaceLayout()).observe($('#knowledge-stage'));
await refresh(true);
chatUI=initChat({api,esc,icon,getResources:()=>state.resources,getSettings:()=>state.settings,openResource:openReader,showSettings,modal,closeModal,getCollapsed:()=>layoutPrefs.chatCollapsed,onLayout:applyWorkspaceLayout,onCollapsedChange:collapsed=>{layoutPrefs.chatCollapsed=collapsed;applyWorkspaceLayout();saveLayout({chatCollapsed:collapsed});}});
setInterval(()=>refresh(),1600);
